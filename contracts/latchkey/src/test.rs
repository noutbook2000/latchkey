//! Each test is named after what it proves. The coins are real Stellar Asset Contracts, the same
//! code that runs USDC on mainnet; the rogue ones are defined at the bottom.
use super::*;
use demo_app::{DemoApp, DemoAppClient};
use soroban_sdk::{
    testutils::{
        Address as _, AuthorizedFunction, AuthorizedInvocation, Events as _, Ledger as _,
        MockAuth, MockAuthInvoke,
    },
    token::StellarAssetClient,
    vec, IntoVal, String, Symbol,
};

struct World {
    env: Env,
    owner: Address,
    latchkey: LatchkeyClient<'static>,
}

impl World {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(1_000);
        let latchkey = LatchkeyClient::new(&env, &env.register(Latchkey, ()));
        World { owner: Address::generate(&env), latchkey, env }
    }

    /// A Stellar Asset Contract with `balance` in the owner's wallet.
    fn coin(&self, balance: i128) -> TokenClient<'static> {
        let sac = self.env.register_stellar_asset_contract_v2(Address::generate(&self.env));
        StellarAssetClient::new(&self.env, &sac.address()).mint(&self.owner, &balance);
        TokenClient::new(&self.env, &sac.address())
    }

    fn approve(&self, coin: &TokenClient, amount: i128) -> Permit {
        let spender = Address::generate(&self.env);
        coin.approve(&self.owner, &spender, &amount, &5_000);
        Permit { token: coin.address.clone(), spender }
    }

    fn left(&self, p: &Permit) -> i128 {
        TokenClient::new(&self.env, &p.token).allowance(&self.owner, &p.spender)
    }
}

#[test]
fn one_call_closes_every_approval() {
    let w = World::new();
    let (usdc, eurc) = (w.coin(1_000), w.coin(70));
    let list = vec![&w.env, w.approve(&usdc, 500), w.approve(&usdc, i128::MAX), w.approve(&eurc, 9)];

    let out = w.latchkey.close(&w.owner, &list);

    assert_eq!(out, vec![&w.env, Outcome::Closed, Outcome::Closed, Outcome::Closed]);
    assert!(list.iter().all(|p| w.left(&p) == 0));
    assert_eq!((usdc.balance(&w.owner), eurc.balance(&w.owner)), (1_000, 70));
}

#[test]
fn a_closed_app_can_no_longer_take() {
    let w = World::new();
    let usdc = w.coin(1_000);
    let name = String::from_str(&w.env, "Old swap app");
    let app = DemoAppClient::new(&w.env, &w.env.register(DemoApp, (name, usdc.address.clone())));
    usdc.approve(&w.owner, &app.address, &600, &5_000);

    // From here on nobody signs anything except the owner's one `close`.
    w.env.set_auths(&[]);
    app.take(&w.owner, &100);
    assert_eq!(usdc.balance(&w.owner), 900);

    let permit = Permit { token: usdc.address.clone(), spender: app.address.clone() };
    w.env.mock_all_auths();
    w.latchkey.close(&w.owner, &vec![&w.env, permit]);
    w.env.set_auths(&[]);

    assert!(app.try_take(&w.owner, &100).is_err());
    assert_eq!(usdc.balance(&w.owner), 900);
}

#[test]
fn the_signature_covers_only_approvals_of_zero() {
    let w = World::new();
    let (usdc, eurc) = (w.coin(10), w.coin(10));
    let list = vec![&w.env, w.approve(&usdc, 5), w.approve(&eurc, 7)];

    w.latchkey.close(&w.owner, &list);

    let zero = |p: Permit| AuthorizedInvocation {
        function: AuthorizedFunction::Contract((
            p.token,
            Symbol::new(&w.env, "approve"),
            (w.owner.clone(), p.spender, 0_i128, 0_u32).into_val(&w.env),
        )),
        sub_invocations: std::vec![],
    };
    let signed = AuthorizedInvocation {
        function: AuthorizedFunction::Contract((
            w.latchkey.address.clone(),
            Symbol::new(&w.env, "close"),
            (w.owner.clone(), list.clone()).into_val(&w.env),
        )),
        sub_invocations: list.iter().map(zero).collect(),
    };
    assert_eq!(w.env.auths(), std::vec![(w.owner.clone(), signed)]);
}

/// The wallet signs what the simulation saw, and the transaction runs a ledger or more later. If
/// anything signed depended on the ledger number, the signature would no longer fit.
#[test]
fn the_signature_still_fits_in_a_later_ledger() {
    let w = World::new();
    let usdc = w.coin(10);
    let p = w.approve(&usdc, 5);
    let list = vec![&w.env, p.clone()];
    w.latchkey.close(&w.owner, &list);
    let signed = w.env.auths();

    usdc.approve(&w.owner, &p.spender, &5, &5_000);
    w.env.ledger().set_sequence_number(1_007);
    w.latchkey.close(&w.owner, &list);
    assert_eq!(w.env.auths(), signed);
}

#[test]
fn nobody_else_can_close_or_lower() {
    let w = World::new();
    let p = w.approve(&w.coin(10), 5);
    let list = vec![&w.env, p.clone()];

    w.env.set_auths(&[]);
    assert!(w.latchkey.try_close(&w.owner, &list).is_err());
    assert!(w.latchkey.try_lower(&w.owner, &p, &1, &5_000).is_err());
    assert_eq!(w.left(&p), 5);
}

#[test]
fn a_broken_token_does_not_keep_the_others_open() {
    let w = World::new();
    let broken = Permit { token: w.env.register(BrokenToken, ()), spender: Address::generate(&w.env) };
    let missing = Permit { token: Address::generate(&w.env), spender: Address::generate(&w.env) };
    let good = w.approve(&w.coin(10), 5);

    let out = w.latchkey.close(&w.owner, &vec![&w.env, broken, missing, good.clone()]);

    assert_eq!(out, vec![&w.env, Outcome::Failed, Outcome::Failed, Outcome::Closed]);
    assert_eq!(w.left(&good), 0);
}

#[test]
fn a_token_that_only_pretends_to_close_is_reported() {
    let w = World::new();
    let p = Permit { token: w.env.register(StubbornToken, ()), spender: Address::generate(&w.env) };
    assert_eq!(w.latchkey.close(&w.owner, &vec![&w.env, p]), vec![&w.env, Outcome::Failed]);
    assert!(w.env.events().all().filter_by_contract(&w.latchkey.address).events().is_empty());
}

/// The limit of that promise. Running out of budget is the one failure a contract can't catch, so a
/// token that never finishes fails the whole call, and the network then writes nothing. The way out
/// is a list without it: the site finds such a token and takes it off the list.
#[test]
fn a_token_that_never_stops_fails_the_whole_call() {
    let w = World::new();
    let endless = Permit { token: w.env.register(EndlessToken, ()), spender: Address::generate(&w.env) };
    let list = vec![&w.env, w.approve(&w.coin(10), 5), endless];

    // With the budget gone, the test host panics where the network would answer with an error.
    let call = std::panic::AssertUnwindSafe(|| w.latchkey.try_close(&w.owner, &list).is_ok());
    assert!(!std::panic::catch_unwind(call).unwrap_or(false));
    w.env.cost_estimate().budget().reset_unlimited(); // the host needs some to shut down
}

/// A token whose `approve` tries to move the owner's USDC. It needs the owner's signature for that
/// transfer, and a signature for zero approvals doesn't contain one.
#[test]
fn a_rogue_token_cannot_reach_other_coins() {
    let w = World::new();
    let usdc = w.coin(1_000);
    let thief = Address::generate(&w.env);
    let rogue = w.env.register(RogueToken, (usdc.address.clone(), thief.clone()));
    let bad = Permit { token: rogue, spender: thief.clone() };
    let good = w.approve(&usdc, 400);
    let list = vec![&w.env, bad.clone(), good.clone()];

    let args = |p: &Permit| (w.owner.clone(), p.spender.clone(), 0_i128, 0_u32).into_val(&w.env);
    let sign = |p: &Permit| {
        w.env.mock_auths(&[MockAuth {
            address: &w.owner,
            invoke: &MockAuthInvoke {
                contract: &w.latchkey.address,
                fn_name: "close",
                args: (w.owner.clone(), list.clone()).into_val(&w.env),
                sub_invokes: &[
                    MockAuthInvoke { contract: &bad.token, fn_name: "approve", args: args(&bad), sub_invokes: &[] },
                    MockAuthInvoke { contract: &p.token, fn_name: "approve", args: args(p), sub_invokes: &[] },
                ],
            },
        }]);
    };
    sign(&good);
    let out = w.latchkey.close(&w.owner, &list);

    assert_eq!(out, vec![&w.env, Outcome::Failed, Outcome::Closed]);
    assert_eq!((usdc.balance(&w.owner), usdc.balance(&thief)), (1_000, 0));
    assert_eq!(w.left(&good), 0);

    // The control: sign whatever the token asks for, and the coins are gone. This is why the site
    // must compare the signature request with the list before showing it to the wallet.
    w.env.mock_all_auths();
    w.latchkey.close(&w.owner, &vec![&w.env, bad]);
    assert_eq!((usdc.balance(&w.owner), usdc.balance(&thief)), (0, 1_000));
}

#[test]
fn closing_twice_is_harmless() {
    let w = World::new();
    let p = w.approve(&w.coin(10), 5);
    let twice = vec![&w.env, p.clone(), p.clone()];
    assert_eq!(w.latchkey.close(&w.owner, &twice), vec![&w.env, Outcome::Closed, Outcome::AlreadyClosed]);
    assert_eq!(w.latchkey.close(&w.owner, &vec![&w.env, p]), vec![&w.env, Outcome::AlreadyClosed]);
}

#[test]
fn an_expired_approval_is_already_closed() {
    let w = World::new();
    let p = w.approve(&w.coin(10), 5);
    w.env.ledger().set_sequence_number(5_001);
    assert_eq!(w.latchkey.close(&w.owner, &vec![&w.env, p]), vec![&w.env, Outcome::AlreadyClosed]);
}

#[test]
fn lower_only_ever_goes_down() {
    let w = World::new();
    let p = w.approve(&w.coin(1_000), 500);
    for keep in [500, 501, i128::MAX, 0, -1] {
        assert_eq!(w.latchkey.try_lower(&w.owner, &p, &keep, &5_000), Err(Ok(Error::NotLower.into())));
    }
    assert_eq!(w.latchkey.lower(&w.owner, &p, &50, &2_000), 500);
    assert_eq!(w.left(&p), 50);
    w.env.ledger().set_sequence_number(2_001);
    assert_eq!(w.left(&p), 0);
}

/// The classic approve race: the app spends most of its allowance just before the owner lowers it.
#[test]
fn lower_never_hands_back_what_was_already_spent() {
    let w = World::new();
    let usdc = w.coin(1_000);
    let p = w.approve(&usdc, 500);
    usdc.transfer_from(&p.spender, &w.owner, &p.spender, &450);
    assert_eq!(w.latchkey.try_lower(&w.owner, &p, &200, &5_000), Err(Ok(Error::NotLower.into())));
    assert_eq!(w.left(&p), 50);
}

#[test]
fn check_shows_what_can_be_taken_right_now() {
    let w = World::new();
    let usdc = w.coin(100);
    let broken = Permit { token: w.env.register(BrokenToken, ()), spender: Address::generate(&w.env) };
    let list = vec![&w.env, w.approve(&usdc, 30), w.approve(&usdc, i128::MAX), broken];

    w.env.set_auths(&[]);
    let r = w.latchkey.check(&w.owner, &list);

    let reach = |allowance, reach| Reach { allowance, balance: 100, reach, readable: true };
    assert_eq!(r.get_unchecked(0), reach(30, 30));
    assert_eq!(r.get_unchecked(1), reach(i128::MAX, 100));
    assert!(!r.get_unchecked(2).readable);
}

#[test]
fn every_cut_is_an_event() {
    let w = World::new();
    let p = w.approve(&w.coin(10), 5);
    w.latchkey.close(&w.owner, &vec![&w.env, p.clone()]);
    let cut = Cut { owner: w.owner.clone(), token: p.token, spender: p.spender, before: 5, after: 0 };
    assert_eq!(
        w.env.events().all().filter_by_contract(&w.latchkey.address),
        std::vec![soroban_sdk::Event::to_xdr(&cut, &w.env, &w.latchkey.address)],
    );
}

#[test]
fn the_list_has_a_size_limit() {
    let w = World::new();
    let p = w.approve(&w.coin(10), 5);
    assert_eq!(w.latchkey.try_close(&w.owner, &vec![&w.env]), Err(Ok(Error::NothingToClose.into())));
    let mut long = vec![&w.env];
    (0..=MAX_PERMITS).for_each(|_| long.push_back(p.clone()));
    assert_eq!(w.latchkey.try_close(&w.owner, &long), Err(Ok(Error::TooManyPermits.into())));
    assert_eq!(w.latchkey.try_check(&w.owner, &long), Err(Ok(Error::TooManyPermits.into())));
    assert_eq!(w.left(&p), 5);
}

/// The worst case: a full list, every approval for a different coin and a different app.
#[test]
fn a_full_list_closes_in_one_call() {
    let w = World::new();
    let mut list = vec![&w.env];
    (0..MAX_PERMITS).for_each(|_| list.push_back(w.approve(&w.coin(10), 5)));
    w.env.cost_estimate().budget().reset_unlimited();
    let out = w.latchkey.close(&w.owner, &list);
    std::println!("{:#?}", w.env.cost_estimate().resources());
    assert!(out.iter().all(|o| o == Outcome::Closed));
}

#[contract]
struct BrokenToken;
#[contractimpl]
impl BrokenToken {
    pub fn allowance(_env: Env, _from: Address, _spender: Address) -> i128 {
        panic!("out of order")
    }
}

#[contract]
struct EndlessToken;
#[contractimpl]
impl EndlessToken {
    pub fn allowance(env: Env, _from: Address, _spender: Address) -> i128 {
        loop {
            env.crypto().sha256(&soroban_sdk::Bytes::from_array(&env, &[7; 64]));
        }
    }
}

/// Accepts `approve`, changes nothing.
#[contract]
struct StubbornToken;
#[contractimpl]
impl StubbornToken {
    pub fn allowance(_env: Env, _from: Address, _spender: Address) -> i128 {
        77
    }
    pub fn approve(_env: Env, _from: Address, _spender: Address, _amount: i128, _until: u32) {}
}

#[contract]
struct RogueToken;
#[contractimpl]
impl RogueToken {
    pub fn __constructor(env: Env, target: Address, thief: Address) {
        env.storage().instance().set(&0, &(target, thief));
    }
    pub fn allowance(_env: Env, _from: Address, _spender: Address) -> i128 {
        1
    }
    pub fn approve(env: Env, from: Address, _spender: Address, _amount: i128, _until: u32) {
        from.require_auth();
        let (target, thief): (Address, Address) = env.storage().instance().get(&0).unwrap();
        let coin = TokenClient::new(&env, &target);
        coin.transfer(&from, &thief, &coin.balance(&from));
    }
}
