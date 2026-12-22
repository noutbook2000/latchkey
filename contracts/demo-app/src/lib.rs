//! A stand-in for an app you once approved: it takes coins from anyone whose approval is still
//! open, with no new signature from them. For the testnet demo only. It works with the one token
//! set at deployment, keeps a tab of what it took, and hands it all back on request.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token::TokenClient,
    Address, Env, String,
};

#[contracttype]
#[derive(Clone)]
enum Key {
    Name,
    Token,
    Taken(Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
    NothingTaken = 2,
}

const DAY: u32 = 17_280;

#[contract]
pub struct DemoApp;

#[contractimpl]
impl DemoApp {
    pub fn __constructor(env: Env, name: String, token: Address) {
        env.storage().instance().set(&Key::Name, &name);
        env.storage().instance().set(&Key::Token, &token);
    }

    pub fn name(env: Env) -> String {
        env.storage().instance().get(&Key::Name).unwrap()
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&Key::Token).unwrap()
    }

    pub fn taken(env: Env, owner: Address) -> i128 {
        env.storage().persistent().get(&Key::Taken(owner)).unwrap_or(0)
    }

    /// Takes `amount` from `owner`. Anyone can call it, and `owner` signs nothing: that is the
    /// point of the demo. It works only while the owner's approval of this app is open.
    pub fn take(env: Env, owner: Address, amount: i128) -> i128 {
        if amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        let app = env.current_contract_address();
        TokenClient::new(&env, &Self::token(env.clone())).transfer_from(&app, &owner, &app, &amount);
        let total = Self::taken(env.clone(), owner.clone()) + amount;
        let key = Key::Taken(owner);
        env.storage().persistent().set(&key, &total);
        env.storage().persistent().extend_ttl(&key, DAY, 30 * DAY);
        env.storage().instance().extend_ttl(DAY, 30 * DAY);
        total
    }

    /// Gives `owner` back everything this app took. Anyone can call it; it only ever pays `owner`.
    pub fn give_back(env: Env, owner: Address) -> i128 {
        let total = Self::taken(env.clone(), owner.clone());
        if total == 0 {
            panic_with_error!(&env, Error::NothingTaken);
        }
        env.storage().persistent().remove(&Key::Taken(owner.clone()));
        let app = env.current_contract_address();
        TokenClient::new(&env, &Self::token(env.clone())).transfer(&app, &owner, &total);
        total
    }
}

#[cfg(test)]
mod test;
