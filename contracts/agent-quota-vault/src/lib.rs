#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    String,
};

const PERSISTENT_LIFETIME_THRESHOLD: u32 = 5_000;
const PERSISTENT_BUMP_AMOUNT: u32 = 518_400; // ~30 days at ~5s/ledger

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    PolicyAlreadyExists = 1,
    PolicyNotFound = 2,
    PolicyPaused = 3,
    PolicyExpired = 4,
    InvalidAmount = 5,
    InvalidCap = 6,
    InvalidExpiry = 7,
    PerCallCapExceeded = 8,
    BudgetExceeded = 9,
    ArithmeticOverflow = 10,
    NoRemainingBudget = 11,
    ExpiryNotExtended = 12,
    NonZeroBalance = 13,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
    pub budget: i128,
    pub spent: i128,
    pub max_per_call: i128,
    pub expiry_ledger: u32,
    pub paused: bool,
    pub call_count: u64,
    pub label: String,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub id: u64,
    pub agent: Address,
    pub provider: Address,
    pub token: Address,
    pub amount: i128,
    pub ledger: u32,
    pub memo: String,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Policy(Address),
    Receipt(u64),
    ReceiptCounter,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyCreated {
    #[topic]
    pub owner: Address,
    #[topic]
    pub agent: Address,
    pub token: Address,
    pub budget: i128,
    pub max_per_call: i128,
    pub expiry_ledger: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyToppedUp {
    #[topic]
    pub agent: Address,
    pub amount: i128,
    pub new_budget: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct QuotaSpent {
    #[topic]
    pub agent: Address,
    #[topic]
    pub provider: Address,
    pub receipt_id: u64,
    pub amount: i128,
    pub remaining: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyPauseChanged {
    #[topic]
    pub agent: Address,
    pub paused: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CapUpdated {
    #[topic]
    pub agent: Address,
    pub new_max_per_call: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UnusedWithdrawn {
    #[topic]
    pub owner: Address,
    #[topic]
    pub agent: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyRenewed {
    #[topic]
    pub agent: Address,
    pub old_expiry_ledger: u32,
    pub new_expiry_ledger: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyClosed {
    #[topic]
    pub owner: Address,
    #[topic]
    pub agent: Address,
}

fn load_policy(env: &Env, agent: &Address) -> Result<Policy, VaultError> {
    let key = DataKey::Policy(agent.clone());
    env.storage()
        .persistent()
        .get(&key)
        .ok_or(VaultError::PolicyNotFound)
}

fn save_policy(env: &Env, policy: &Policy) {
    // Keep the instance (including the receipt counter) and code live too.
    env.storage()
        .instance()
        .extend_ttl(PERSISTENT_LIFETIME_THRESHOLD, PERSISTENT_BUMP_AMOUNT);
    let key = DataKey::Policy(policy.agent.clone());
    env.storage().persistent().set(&key, policy);
    env.storage().persistent().extend_ttl(
        &key,
        PERSISTENT_LIFETIME_THRESHOLD,
        PERSISTENT_BUMP_AMOUNT,
    );
}

fn next_receipt_id(env: &Env) -> Result<u64, VaultError> {
    let key = DataKey::ReceiptCounter;
    let current: u64 = env.storage().instance().get(&key).unwrap_or(0);
    let next = current
        .checked_add(1)
        .ok_or(VaultError::ArithmeticOverflow)?;
    env.storage().instance().set(&key, &next);
    Ok(next)
}

#[contract]
pub struct AgentQuotaVault;

#[contractimpl]
impl AgentQuotaVault {
    pub fn create_policy(
        env: Env,
        owner: Address,
        agent: Address,
        token: Address,
        budget: i128,
        max_per_call: i128,
        expiry_ledger: u32,
        label: String,
    ) -> Result<(), VaultError> {
        // Dual authorization: prevent unauthorized front-run binding of an agent
        owner.require_auth();
        agent.require_auth();

        let key = DataKey::Policy(agent.clone());
        if env.storage().persistent().has(&key) {
            return Err(VaultError::PolicyAlreadyExists);
        }
        if budget <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        if max_per_call <= 0 || max_per_call > budget {
            return Err(VaultError::InvalidCap);
        }
        if expiry_ledger <= env.ledger().sequence() {
            return Err(VaultError::InvalidExpiry);
        }

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&owner, &env.current_contract_address(), &budget);

        let policy = Policy {
            owner: owner.clone(),
            agent: agent.clone(),
            token: token.clone(),
            budget,
            spent: 0,
            max_per_call,
            expiry_ledger,
            paused: false,
            call_count: 0,
            label,
        };
        save_policy(&env, &policy);

        PolicyCreated {
            owner,
            agent,
            token,
            budget,
            max_per_call,
            expiry_ledger,
        }
        .publish(&env);

        Ok(())
    }

    pub fn renew_policy(
        env: Env,
        agent: Address,
        new_expiry_ledger: u32,
    ) -> Result<(), VaultError> {
        let mut policy = load_policy(&env, &agent)?;
        policy.owner.require_auth();

        let current_ledger = env.ledger().sequence();
        if new_expiry_ledger <= current_ledger {
            return Err(VaultError::InvalidExpiry);
        }
        if new_expiry_ledger <= policy.expiry_ledger {
            return Err(VaultError::ExpiryNotExtended);
        }

        let old_expiry_ledger = policy.expiry_ledger;
        policy.expiry_ledger = new_expiry_ledger;
        save_policy(&env, &policy);

        PolicyRenewed {
            agent,
            old_expiry_ledger,
            new_expiry_ledger,
        }
        .publish(&env);

        Ok(())
    }

    pub fn close_policy(env: Env, agent: Address) -> Result<(), VaultError> {
        let policy = load_policy(&env, &agent)?;
        policy.owner.require_auth();

        let remaining = policy
            .budget
            .checked_sub(policy.spent)
            .ok_or(VaultError::ArithmeticOverflow)?;
        if remaining != 0 {
            return Err(VaultError::NonZeroBalance);
        }

        let key = DataKey::Policy(agent.clone());
        env.storage().persistent().remove(&key);

        PolicyClosed {
            owner: policy.owner,
            agent,
        }
        .publish(&env);

        Ok(())
    }

    pub fn top_up(env: Env, agent: Address, amount: i128) -> Result<i128, VaultError> {
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let mut policy = load_policy(&env, &agent)?;
        policy.owner.require_auth();

        let new_budget = policy
            .budget
            .checked_add(amount)
            .ok_or(VaultError::ArithmeticOverflow)?;

        let token_client = token::Client::new(&env, &policy.token);
        token_client.transfer(&policy.owner, &env.current_contract_address(), &amount);

        policy.budget = new_budget;
        save_policy(&env, &policy);

        PolicyToppedUp {
            agent,
            amount,
            new_budget,
        }
        .publish(&env);

        Ok(new_budget)
    }

    pub fn spend(
        env: Env,
        agent: Address,
        provider: Address,
        amount: i128,
        memo: String,
    ) -> Result<u64, VaultError> {
        agent.require_auth();

        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let mut policy = load_policy(&env, &agent)?;
        if policy.paused {
            return Err(VaultError::PolicyPaused);
        }
        let current_ledger = env.ledger().sequence();
        if current_ledger > policy.expiry_ledger {
            return Err(VaultError::PolicyExpired);
        }
        if amount > policy.max_per_call {
            return Err(VaultError::PerCallCapExceeded);
        }

        let new_spent = policy
            .spent
            .checked_add(amount)
            .ok_or(VaultError::ArithmeticOverflow)?;
        if new_spent > policy.budget {
            return Err(VaultError::BudgetExceeded);
        }

        let remaining = policy
            .budget
            .checked_sub(new_spent)
            .ok_or(VaultError::ArithmeticOverflow)?;
        policy.call_count = policy
            .call_count
            .checked_add(1)
            .ok_or(VaultError::ArithmeticOverflow)?;
        let receipt_id = next_receipt_id(&env)?;

        let token_client = token::Client::new(&env, &policy.token);
        token_client.transfer(&env.current_contract_address(), &provider, &amount);

        policy.spent = new_spent;
        save_policy(&env, &policy);

        let receipt = Receipt {
            id: receipt_id,
            agent: agent.clone(),
            provider: provider.clone(),
            token: policy.token.clone(),
            amount,
            ledger: current_ledger,
            memo,
        };
        let rkey = DataKey::Receipt(receipt_id);
        env.storage().persistent().set(&rkey, &receipt);
        env.storage().persistent().extend_ttl(
            &rkey,
            PERSISTENT_LIFETIME_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );

        QuotaSpent {
            agent,
            provider,
            receipt_id,
            amount,
            remaining,
        }
        .publish(&env);

        Ok(receipt_id)
    }

    pub fn set_paused(env: Env, agent: Address, paused: bool) -> Result<(), VaultError> {
        let mut policy = load_policy(&env, &agent)?;
        policy.owner.require_auth();

        policy.paused = paused;
        save_policy(&env, &policy);

        PolicyPauseChanged { agent, paused }.publish(&env);
        Ok(())
    }

    pub fn update_cap(env: Env, agent: Address, new_max_per_call: i128) -> Result<(), VaultError> {
        let mut policy = load_policy(&env, &agent)?;
        policy.owner.require_auth();

        if new_max_per_call <= 0 || new_max_per_call > policy.budget {
            return Err(VaultError::InvalidCap);
        }

        policy.max_per_call = new_max_per_call;
        save_policy(&env, &policy);

        CapUpdated {
            agent,
            new_max_per_call,
        }
        .publish(&env);
        Ok(())
    }

    pub fn withdraw_unused(env: Env, agent: Address) -> Result<i128, VaultError> {
        let mut policy = load_policy(&env, &agent)?;
        policy.owner.require_auth();

        let remaining = policy
            .budget
            .checked_sub(policy.spent)
            .ok_or(VaultError::ArithmeticOverflow)?;
        if remaining <= 0 {
            return Err(VaultError::NoRemainingBudget);
        }

        let token_client = token::Client::new(&env, &policy.token);
        token_client.transfer(&env.current_contract_address(), &policy.owner, &remaining);

        policy.budget = policy.spent;
        policy.paused = true;
        save_policy(&env, &policy);

        UnusedWithdrawn {
            owner: policy.owner,
            agent,
            amount: remaining,
        }
        .publish(&env);

        Ok(remaining)
    }

    pub fn get_policy(env: Env, agent: Address) -> Result<Policy, VaultError> {
        load_policy(&env, &agent)
    }

    pub fn get_remaining(env: Env, agent: Address) -> Result<i128, VaultError> {
        let policy = load_policy(&env, &agent)?;
        policy
            .budget
            .checked_sub(policy.spent)
            .ok_or(VaultError::ArithmeticOverflow)
    }

    pub fn get_receipt(env: Env, receipt_id: u64) -> Option<Receipt> {
        env.storage()
            .persistent()
            .get(&DataKey::Receipt(receipt_id))
    }

    pub fn get_receipt_count(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::ReceiptCounter)
            .unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
