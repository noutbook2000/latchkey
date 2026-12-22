//! Closes a real wallet's approvals of real mainnet coins, on a local copy of the ledger, with the
//! built wasm. Nothing is sent anywhere. It needs a copy made by `scripts/mainnet-copy.mjs`:
//!   MAINNET_COPY=<file> LATCHKEY_WASM=<file> cargo test --test mainnet_copy -- --ignored --nocapture
use latchkey::{LatchkeyClient, Outcome, Permit};
use soroban_ledger_snapshot::LedgerSnapshot;
use soroban_sdk::{
    testutils::{AuthorizedFunction, AuthorizedInvocation},
    token::TokenClient,
    xdr::{LedgerEntry, LedgerEntryData, LedgerEntryExt, LedgerKey, Limits, ReadXdr},
    Address, Env, IntoVal, Symbol, Vec,
};

fn bytes(hex: &str) -> std::vec::Vec<u8> {
    (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect()
}

#[test]
#[ignore = "needs a copy of mainnet entries"]
fn closes_real_approvals_on_a_copy_of_mainnet() {
    let file = std::fs::read_to_string(std::env::var("MAINNET_COPY").unwrap()).unwrap();
    let wasm = std::fs::read(std::env::var("LATCHKEY_WASM").unwrap()).unwrap();
    let rows: std::vec::Vec<std::vec::Vec<&str>> = file.lines().map(|l| l.split(' ').collect()).collect();
    let of = |kind: &'static str| rows.iter().filter(move |r| r[0] == kind);

    let ledger = of("ledger").next().unwrap();
    let mut copy = LedgerSnapshot {
        protocol_version: 30,
        sequence_number: ledger[1].parse().unwrap(),
        timestamp: ledger[2].parse().unwrap(),
        base_reserve: 5_000_000,
        min_persistent_entry_ttl: 4_096,
        min_temp_entry_ttl: 16,
        max_entry_ttl: 3_110_400,
        ..Default::default()
    };
    for r in of("entry") {
        let key = LedgerKey::from_xdr(bytes(r[1]), Limits::none()).unwrap();
        let data = LedgerEntryData::from_xdr(bytes(r[2]), Limits::none()).unwrap();
        let entry = LedgerEntry { last_modified_ledger_seq: 0, data, ext: LedgerEntryExt::V0 };
        let until = r[3].parse::<u32>().ok().filter(|l| *l > 0);
        copy.ledger_entries.push((Box::new(key), (Box::new(entry), until)));
    }

    let env = Env::from_ledger_snapshot(copy);
    let owner = Address::from_str(&env, of("owner").next().unwrap()[1]);
    let mut permits = Vec::new(&env);
    of("permit").for_each(|r| {
        permits.push_back(Permit { token: Address::from_str(&env, r[1]), spender: Address::from_str(&env, r[2]) })
    });
    let id = env.register(wasm.as_slice(), ());
    let latchkey = LatchkeyClient::new(&env, &id);

    let before = latchkey.check(&owner, &permits);
    assert!(before.iter().all(|r| r.readable));
    let open = before.iter().filter(|r| r.allowance > 0).count();
    assert!(open > 0, "every approval in the copy is already used up");
    let coins = |env: &Env| -> std::vec::Vec<i128> {
        permits.iter().map(|p| TokenClient::new(env, &p.token).balance(&owner)).collect()
    };
    let had = coins(&env);

    env.mock_all_auths();
    let out = latchkey.close(&owner, &permits);
    let used = env.cost_estimate().resources();

    // One signature, and it covers approvals of zero and nothing else.
    let zero = permits.iter().zip(before.iter()).filter(|(_, r)| r.allowance != 0).map(|(p, _)| {
        AuthorizedInvocation {
            function: AuthorizedFunction::Contract((
                p.token,
                Symbol::new(&env, "approve"),
                (owner.clone(), p.spender, 0_i128, 0_u32).into_val(&env),
            )),
            sub_invocations: vec![],
        }
    });
    let signed = AuthorizedInvocation {
        function: AuthorizedFunction::Contract((
            id.clone(),
            Symbol::new(&env, "close"),
            (owner.clone(), permits.clone()).into_val(&env),
        )),
        sub_invocations: zero.collect(),
    };
    assert_eq!(env.auths(), vec![(owner.clone(), signed)]);

    assert!(out.iter().all(|o| o != Outcome::Failed));
    assert_eq!(out.iter().filter(|o| *o == Outcome::Closed).count(), open);
    assert!(latchkey.check(&owner, &permits).iter().all(|r| r.allowance == 0 && r.reach == 0));
    assert_eq!(coins(&env), had);
    println!(
        "approvals {}, open before {open}, closed with 1 signature; instructions {}, writes {}, events {} B",
        permits.len(), used.instructions, used.write_entries, used.contract_events_size_bytes,
    );
}
