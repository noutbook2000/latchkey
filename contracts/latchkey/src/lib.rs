//! Latchkey: see who can still take coins from your wallet, and close it all with one signature.
//!
//! A SEP-41 `approve` lets a spender (an app, a bot, an AI agent) pull coins later without asking
//! again. A Soroban transaction can call only one contract, so closing ten approvals by hand means
//! ten transactions. `close` does it in one.
//!
//! The contract holds nothing: no coins, no storage, no admin, no upgrade. Everything it does to a
//! wallet needs that wallet's signature, and it can only ever make an approval smaller.
#![no_std]

#[cfg(test)]
extern crate std;

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenClient, Address, Env, Vec,
};

/// Most approvals one call accepts, to stay inside a transaction's limits.
pub const MAX_PERMITS: u32 = 20;

/// One approval to look at or close: `spender` may take `token` from the owner.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Permit {
    pub token: Address,
    pub spender: Address,
}

/// What an approval can do right now.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reach {
    /// What the spender is still allowed to take.
    pub allowance: i128,
    /// What the owner has.
    pub balance: i128,
    /// What the spender could take this second: the smaller of the two.
    pub reach: i128,
    /// False when the token didn't answer; the numbers are then zero and mean nothing.
    pub readable: bool,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Outcome {
    /// Closed now, and read back as zero.
    Closed = 0,
    /// There was nothing left to close.
    AlreadyClosed = 1,
    /// The token refused or still reports an allowance. The other approvals are not affected.
    Failed = 2,
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NothingToClose = 1,
    TooManyPermits = 2,
    /// `lower` only makes an approval smaller, and never to zero or less: that is `close`.
    NotLower = 3,
}

/// `before` is what the spender could still take, `after` what it can take now.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Cut {
    #[topic]
    pub owner: Address,
    #[topic]
    pub token: Address,
    #[topic]
    pub spender: Address,
    pub before: i128,
    pub after: i128,
}

#[contract]
pub struct Latchkey;

#[contractimpl]
impl Latchkey {
    /// Closes every approval in the list with one signature of `owner`. An approval whose token
    /// fails is reported and skipped, so one broken token can't keep the others open.
    pub fn close(env: Env, owner: Address, permits: Vec<Permit>) -> Vec<Outcome> {
        owner.require_auth();
        if permits.is_empty() {
            panic_with_error!(&env, Error::NothingToClose);
        }
        check_size(&env, &permits);
        let mut out = Vec::new(&env);
        for p in permits.iter() {
            out.push_back(close_one(&env, &owner, p));
        }
        out
    }

    /// Lowers one approval to `keep`, valid until ledger `until`. The current allowance is read in
    /// the same call, so the result is never more than the spender could already take.
    pub fn lower(env: Env, owner: Address, permit: Permit, keep: i128, until: u32) -> i128 {
        owner.require_auth();
        let Permit { token, spender } = permit;
        let coin = TokenClient::new(&env, &token);
        let before = coin.allowance(&owner, &spender);
        if keep <= 0 || keep >= before {
            panic_with_error!(&env, Error::NotLower);
        }
        coin.approve(&owner, &spender, &keep, &until);
        Cut { owner, token, spender, before, after: keep }.publish(&env);
        before
    }

    /// What each approval can take right now. Read-only: simulate it, nothing to sign.
    pub fn check(env: Env, owner: Address, permits: Vec<Permit>) -> Vec<Reach> {
        check_size(&env, &permits);
        let mut out = Vec::new(&env);
        for p in permits.iter() {
            let coin = TokenClient::new(&env, &p.token);
            let read = (coin.try_allowance(&owner, &p.spender), coin.try_balance(&owner));
            out.push_back(match read {
                (Ok(Ok(allowance)), Ok(Ok(balance))) => Reach {
                    allowance,
                    balance,
                    reach: allowance.min(balance).max(0),
                    readable: true,
                },
                _ => Reach { allowance: 0, balance: 0, reach: 0, readable: false },
            });
        }
        out
    }
}

fn check_size(env: &Env, permits: &Vec<Permit>) {
    if permits.len() > MAX_PERMITS {
        panic_with_error!(env, Error::TooManyPermits);
    }
}

fn close_one(env: &Env, owner: &Address, p: Permit) -> Outcome {
    let coin = TokenClient::new(env, &p.token);
    let before = match coin.try_allowance(owner, &p.spender) {
        Ok(Ok(0)) => return Outcome::AlreadyClosed,
        Ok(Ok(a)) => a,
        _ => return Outcome::Failed,
    };
    // The last argument is a constant on purpose. The owner signs these arguments, and the
    // transaction runs in a later ledger than the one it was signed in, so the current ledger
    // number would break the signature. SEP-41 allows any value when the amount is zero.
    if coin.try_approve(owner, &p.spender, &0, &0).is_err() {
        return Outcome::Failed;
    }
    // Trust the token's own answer after the fact, not the lack of an error.
    if coin.try_allowance(owner, &p.spender) != Ok(Ok(0)) {
        return Outcome::Failed;
    }
    Cut { owner: owner.clone(), token: p.token, spender: p.spender, before, after: 0 }.publish(env);
    Outcome::Closed
}

#[cfg(test)]
mod test;
