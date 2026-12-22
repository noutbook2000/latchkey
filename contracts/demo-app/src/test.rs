use super::*;
use soroban_sdk::{testutils::Address as _, token::StellarAssetClient};

fn setup(env: &Env) -> (Address, TokenClient<'_>, DemoAppClient<'_>) {
    env.mock_all_auths();
    let sac = env.register_stellar_asset_contract_v2(Address::generate(env)).address();
    let owner = Address::generate(env);
    StellarAssetClient::new(env, &sac).mint(&owner, &1_000);
    let app = env.register(DemoApp, (String::from_str(env, "AI agent"), sac.clone()));
    (owner, TokenClient::new(env, &sac), DemoAppClient::new(env, &app))
}

#[test]
fn takes_within_the_approval_without_the_owners_signature() {
    let env = Env::default();
    let (owner, coin, app) = setup(&env);
    coin.approve(&owner, &app.address, &300, &1_000);
    env.set_auths(&[]);
    assert_eq!(app.take(&owner, &100), 100);
    assert_eq!(app.take(&owner, &200), 300);
    assert!(app.try_take(&owner, &1).is_err());
    assert_eq!(coin.balance(&owner), 700);
}

#[test]
fn takes_nothing_without_an_approval() {
    let env = Env::default();
    let (owner, coin, app) = setup(&env);
    assert!(app.try_take(&owner, &1).is_err());
    assert_eq!(app.try_take(&owner, &0), Err(Ok(Error::BadAmount.into())));
    assert_eq!(app.try_take(&owner, &-5), Err(Ok(Error::BadAmount.into())));
    assert_eq!((coin.balance(&owner), app.taken(&owner)), (1_000, 0));
}

#[test]
fn gives_everything_back_once_and_only_to_the_owner() {
    let env = Env::default();
    let (owner, coin, app) = setup(&env);
    coin.approve(&owner, &app.address, &300, &1_000);
    app.take(&owner, &250);
    env.set_auths(&[]);
    let stranger = Address::generate(&env);
    assert_eq!(app.try_give_back(&stranger), Err(Ok(Error::NothingTaken.into())));
    assert_eq!(app.give_back(&owner), 250);
    assert_eq!((coin.balance(&owner), coin.balance(&app.address)), (1_000, 0));
    assert_eq!(app.try_give_back(&owner), Err(Ok(Error::NothingTaken.into())));
}
