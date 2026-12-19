#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, Address, Env, String,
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
