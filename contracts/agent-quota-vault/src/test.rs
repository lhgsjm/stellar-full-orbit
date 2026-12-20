#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, Ledger, MockAuth, MockAuthInvoke},
    token, Address, Env, IntoVal, String, Symbol,
};

fn setup_env() -> (
    Env,
    AgentQuotaVaultClient<'static>,
    Address,
    Address,
    Address,
    Address,
    token::Client<'static>,
    token::StellarAssetClient<'static>,
) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.sequence_number = 1_000;
    });

    let contract_id = env.register(AgentQuotaVault, ());
    let client = AgentQuotaVaultClient::new(&env, &contract_id);

    let token_admin = Address::generate(&env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = token_contract.address();
    let token_client = token::Client::new(&env, &token_id);
    let token_sac = token::StellarAssetClient::new(&env, &token_id);

    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let provider = Address::generate(&env);

    token_sac.mint(&owner, &10_000_000);

    (
        env,
        client,
        owner,
        agent,
        provider,
        token_id,
        token_client,
        token_sac,
    )
}

#[test]
fn test_create_and_spend_happy_path() {
    let (env, client, owner, agent, provider, token_id, token_client, _) = setup_env();

    client.create_policy(
        &owner,
        &agent,
        &token_id,
        &5_000_000,
        &1_000_000,
        &2_000,
        &String::from_str(&env, "research-agent"),
    );

    assert_eq!(token_client.balance(&owner), 5_000_000);
    assert_eq!(client.get_remaining(&agent), 5_000_000);

    let receipt_id = client.spend(
        &agent,
        &provider,
        &750_000,
        &String::from_str(&env, "api:summarize"),
    );
    assert_eq!(receipt_id, 1);
    assert_eq!(token_client.balance(&provider), 750_000);
    assert_eq!(client.get_remaining(&agent), 4_250_000);
    assert_eq!(client.get_receipt_count(), 1);

    let policy = client.get_policy(&agent);
    assert_eq!(policy.spent, 750_000);
    assert_eq!(policy.call_count, 1);

    let receipt = client.get_receipt(&receipt_id).unwrap();
    assert_eq!(receipt.amount, 750_000);
    assert_eq!(receipt.provider, provider);
    assert_eq!(receipt.ledger, 1_000);
}

#[test]
fn test_per_call_cap_enforced() {
    let (env, client, owner, agent, provider, token_id, _, _) = setup_env();

    client.create_policy(
        &owner,
        &agent,
        &token_id,
        &5_000_000,
        &500_000,
        &2_000,
        &String::from_str(&env, "capped-agent"),
    );

    let res = client.try_spend(
        &agent,
        &provider,
        &500_001,
        &String::from_str(&env, "too-expensive"),
    );
    assert_eq!(res, Err(Ok(VaultError::PerCallCapExceeded)));
}

#[test]
fn test_total_budget_enforced() {
    let (env, client, owner, agent, provider, token_id, _, _) = setup_env();

    client.create_policy(
        &owner,
        &agent,
        &token_id,
        &1_000_000,
        &600_000,
        &2_000,
        &String::from_str(&env, "tiny-budget"),
    );

    client.spend(&agent, &provider, &600_000, &String::from_str(&env, "call-1"));
    let res = client.try_spend(&agent, &provider, &500_000, &String::from_str(&env, "call-2"));
    assert_eq!(res, Err(Ok(VaultError::BudgetExceeded)));
}

#[test]
fn test_pause_and_unpause_circuit_breaker() {
    let (env, client, owner, agent, provider, token_id, _, _) = setup_env();

    client.create_policy(
        &owner,
        &agent,
        &token_id,
        &2_000_000,
        &500_000,
        &2_000,
        &String::from_str(&env, "pausable-agent"),
    );

    client.set_paused(&agent, &true);
    let blocked = client.try_spend(&agent, &provider, &100_000, &String::from_str(&env, "blocked"));
    assert_eq!(blocked, Err(Ok(VaultError::PolicyPaused)));

    client.set_paused(&agent, &false);
    let ok_id = client.spend(&agent, &provider, &100_000, &String::from_str(&env, "resumed"));
    assert_eq!(ok_id, 1);
}

#[test]
fn test_expiry_enforced() {
    let (env, client, owner, agent, provider, token_id, _, _) = setup_env();

    client.create_policy(
        &owner,
        &agent,
        &token_id,
        &2_000_000,
        &500_000,
        &1_500,
        &String::from_str(&env, "expiring-agent"),
    );

    env.ledger().with_mut(|li| {
        li.sequence_number = 1_501;
    });

    let res = client.try_spend(&agent, &provider, &100_000, &String::from_str(&env, "late"));
    assert_eq!(res, Err(Ok(VaultError::PolicyExpired)));
}

#[test]
fn test_top_up_update_cap_and_withdraw_unused() {
    let (env, client, owner, agent, provider, token_id, token_client, _) = setup_env();

    client.create_policy(
        &owner,
        &agent,
        &token_id,
        &1_000_000,
        &400_000,
        &2_000,
        &String::from_str(&env, "managed-agent"),
    );

    let new_budget = client.top_up(&agent, &500_000);
    assert_eq!(new_budget, 1_500_000);

    client.update_cap(&agent, &600_000);
    client.spend(&agent, &provider, &600_000, &String::from_str(&env, "api:batch"));

    let reclaimed = client.withdraw_unused(&agent);
    assert_eq!(reclaimed, 900_000);
    assert_eq!(client.get_remaining(&agent), 0);
    assert_eq!(token_client.balance(&owner), 9_400_000);
    assert_eq!(token_client.balance(&provider), 600_000);

    let policy = client.get_policy(&agent);
    assert!(policy.paused);
}

#[test]
fn test_invalid_inputs_rejected() {
    let (env, client, owner, agent, _, token_id, _, _) = setup_env();

    let bad_budget = client.try_create_policy(
        &owner,
        &agent,
        &token_id,
        &0,
        &0,
        &2_000,
        &String::from_str(&env, "bad"),
    );
    assert_eq!(bad_budget, Err(Ok(VaultError::InvalidAmount)));

    let bad_cap = client.try_create_policy(
        &owner,
        &agent,
        &token_id,
        &1_000_000,
        &2_000_000,
        &2_000,
        &String::from_str(&env, "bad-cap"),
    );
    assert_eq!(bad_cap, Err(Ok(VaultError::InvalidCap)));

    let bad_expiry = client.try_create_policy(
        &owner,
        &agent,
        &token_id,
        &1_000_000,
        &100_000,
        &999,
        &String::from_str(&env, "past"),
    );
    assert_eq!(bad_expiry, Err(Ok(VaultError::InvalidExpiry)));
}

#[test]
fn test_renew_policy_before_and_after_expiry() {
    let (env, client, owner, agent, provider, token_id, _, _) = setup_env();

    client.create_policy(
        &owner,
        &agent,
        &token_id,
        &2_000_000,
        &1_000_000,
        &2_000,
        &String::from_str(&env, "renewable"),
    );

    // R01: renew before expiry
    client.renew_policy(&agent, &2_500);
    assert_eq!(client.get_policy(&agent).expiry_ledger, 2_500);

    // Spend partial budget before expiry
    client.spend(&agent, &provider, &600_000, &String::from_str(&env, "call-1"));

    // R04 & R05: reject <= current or <= old expiry
    assert_eq!(
        client.try_renew_policy(&agent, &1_000),
        Err(Ok(VaultError::InvalidExpiry))
    );
    assert_eq!(
        client.try_renew_policy(&agent, &2_500),
        Err(Ok(VaultError::ExpiryNotExtended))
    );

    // Expire policy
    env.ledger().with_mut(|li| {
        li.sequence_number = 2_600;
    });
    assert_eq!(
        client.try_spend(&agent, &provider, &100_000, &String::from_str(&env, "expired")),
        Err(Ok(VaultError::PolicyExpired))
    );

    // R02 & R06: renew after expiry preserves spent amount and restores spending
    client.renew_policy(&agent, &3_500);
    let policy = client.get_policy(&agent);
    assert_eq!(policy.expiry_ledger, 3_500);
    assert_eq!(policy.spent, 600_000);
    assert_eq!(client.get_remaining(&agent), 1_400_000);

    client.spend(&agent, &provider, &400_000, &String::from_str(&env, "call-2"));
    assert_eq!(client.get_remaining(&agent), 1_000_000);
}

#[test]
fn test_renew_does_not_restore_exhausted_budget() {
    let (env, client, owner, agent, provider, token_id, _, _) = setup_env();

    client.create_policy(
        &owner,
        &agent,
        &token_id,
        &1_000_000,
        &1_000_000,
        &2_000,
        &String::from_str(&env, "exhausted"),
    );

    client.spend(&agent, &provider, &1_000_000, &String::from_str(&env, "drain"));
    env.ledger().with_mut(|li| {
        li.sequence_number = 2_100;
    });

    // R11: renewing exhausted policy must not restore budget
    client.renew_policy(&agent, &3_000);
    assert_eq!(client.get_remaining(&agent), 0);
    assert_eq!(
        client.try_spend(&agent, &provider, &1, &String::from_str(&env, "over")),
        Err(Ok(VaultError::BudgetExceeded))
    );
}

#[test]
fn test_close_policy_and_recreate() {
    let (env, client, owner, agent, _, token_id, token_client, token_sac) = setup_env();
    let owner_b = Address::generate(&env);
    token_sac.mint(&owner_b, &5_000_000);

    client.create_policy(
        &owner,
        &agent,
        &token_id,
        &1_000_000,
        &500_000,
        &2_000,
        &String::from_str(&env, "owner-a"),
    );

    // R07: cannot close with non-zero remaining balance
    assert_eq!(
        client.try_close_policy(&agent),
        Err(Ok(VaultError::NonZeroBalance))
    );

    // R08: withdraw unused then close succeeds
    let reclaimed = client.withdraw_unused(&agent);
    assert_eq!(reclaimed, 1_000_000);
    assert_eq!(token_client.balance(&owner), 10_000_000);
    client.close_policy(&agent);

    // R10: double close returns PolicyNotFound
    assert_eq!(
        client.try_close_policy(&agent),
        Err(Ok(VaultError::PolicyNotFound))
    );

    // R09 / Scenario 1: Owner B can now bind the same agent with a fresh policy
    client.create_policy(
        &owner_b,
        &agent,
        &token_id,
        &2_000_000,
        &1_000_000,
        &4_000,
        &String::from_str(&env, "owner-b"),
    );
    let p = client.get_policy(&agent);
    assert_eq!(p.owner, owner_b);
    assert_eq!(p.spent, 0);
    assert_eq!(p.budget, 2_000_000);
}

#[test]
fn test_create_policy_requires_dual_auth() {
    let env = Env::default();
    env.ledger().with_mut(|li| {
        li.sequence_number = 1_000;
    });

    let contract_id = env.register(AgentQuotaVault, ());
    let client = AgentQuotaVaultClient::new(&env, &contract_id);

    let token_admin = Address::generate(&env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = token_contract.address();
    let token_sac = token::StellarAssetClient::new(&env, &token_id);

    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let label = String::from_str(&env, "dual-auth");

    token_sac.mock_all_auths().mint(&owner, &5_000_000);

    // A02: Owner-only mock auth must fail (agent auth missing)
    let owner_only = client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "create_policy",
                args: (
                    owner.clone(),
                    agent.clone(),
                    token_id.clone(),
                    1_000_000i128,
                    500_000i128,
                    2_000u32,
                    label.clone(),
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_create_policy(&owner, &agent, &token_id, &1_000_000, &500_000, &2_000, &label);
    assert!(owner_only.is_err());

    // A03: Agent-only mock auth must fail (owner auth missing)
    let agent_only = client
        .mock_auths(&[MockAuth {
            address: &agent,
            invoke: &MockAuthInvoke {
                contract: &contract_id,
                fn_name: "create_policy",
                args: (
                    owner.clone(),
                    agent.clone(),
                    token_id.clone(),
                    1_000_000i128,
                    500_000i128,
                    2_000u32,
                    label.clone(),
                )
                    .into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_create_policy(&owner, &agent, &token_id, &1_000_000, &500_000, &2_000, &label);
    assert!(agent_only.is_err());

    // A01: Both owner and agent auths succeed (verify both recorded via env.auths())
    env.mock_all_auths();
    client.create_policy(&owner, &agent, &token_id, &1_000_000, &500_000, &2_000, &label);
    let create_sym = Symbol::new(&env, "create_policy");
    let mut owner_authed = false;
    let mut agent_authed = false;
    for (addr, inv) in env.auths() {
        if let AuthorizedFunction::Contract((_, fn_name, _)) = inv.function {
            if fn_name == create_sym {
                if addr == owner {
                    owner_authed = true;
                }
                if addr == agent {
                    agent_authed = true;
                }
            }
        }
    }
    assert!(owner_authed);
    assert!(agent_authed);
}
