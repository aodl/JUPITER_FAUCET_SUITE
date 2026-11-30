# Jupiter integration release gate on 30 November 2026

The dependency correction at `9131294a5b98103f55d089486fa4a1204444e9d5` updates `url` from 2.5.8 to 2.5.9 and its required `form_urlencoded` from 1.2.2 to 1.2.3. The inverse lock tree shows `pocket-ic` test targets through `reqwest`. The locked `wasm32-unknown-unknown` frontend normal and build dependency graph contains neither changed package. No advisory exceptions or security policy changes were made. The full unchanged security gate passed locally and in the hosted rerun. [RustSec advisory](https://rustsec.org/advisories/RUSTSEC-2026-0592) · [Inverse dependency tree](evidence/url-dependency-path.txt) · [Hosted security gate](https://github.com/aodl/JUPITER_FAUCET_SUITE/actions/runs/46483576736)

Both production packages reproduced byte for byte after the lockfile correction. The authorized digests are unchanged.

| Package | SHA-256 |
| --- | --- |
| Jupiter frontend | `3ff8a382943bd58d3e6feb6c42052bb5f96bf648a8742cd83241fddd8f68f505` |
| Network Nexus host | `c10edd8c41d1c47a8f1320be663169824a80119a9692ea58801ec674c0189df4` |

## Production preflight and hold

Jupiter frontend `jufzc-caaaa-aaaar-qb5da-cai` had installed module `8831f1d572a2de437a8f2076bd146bf2ace14b332fa8ff6e6a0abb74dbef5715` on the Fiduciary subnet. Its liquid balance was 6,129,168,877,676 cycles with zero reserved. Reported idle burn was 2,713,849,922 cycles per day and the freezing threshold was 30 days. With 784,628,461,538 cycles for each full installation prepayment, the balance covers freezing, installation and fallback provision. The measured deployed digest is distinct from the candidate and was established from live status. The installed package's source lineage was not inferred from maintained master.

The sole Jupiter frontend controller is `zkkkd-i34qc-367ln-e2u7o-ezznu-dkfqh-gtfvz-cviph-6qa4v-evtfs-wqe`. The active deployment principal can read Jupiter's public status and cannot authorize a Jupiter installation. An exact rollback artifact matching the installed digest was not found in the maintained GitHub release records or the local Jupiter artifacts. The normal release procedure requires the exact approved frontend Wasm, an authorized controller and a verified rollback package. The existing controller must recover or supply the matching rollback package and execute or supervise the Jupiter upgrade through the established deployment workflow. Private keys should remain with their owner. No controller or status setting change is needed.

The exact Nexus preceding and candidate packages passed a focused certified upgrade and rollback rehearsal. The live host matched its expected preceding module and had about 282 additional idle days after two full installation prepayments and freezing. The coordinated release installs Jupiter first. Both production installations remain pending. The planned live verification will check the two new dedicated routes on the principal gateway and custom domain before Nexus installation.

Capture-first was handled independently. Monitoring-only enrollment remains a design proposal. [Monitoring-only design](../../design/monitoring-only-enrollment.md) · [Nexus rollback and design evidence](https://github.com/aodl/Network_Nexus/tree/6362a52b20c9d054f818746af65e2353bbb64507/docs/release-candidates/jupiter-fleet)

A fresh frontend regression run passed all 19 Rust asset tests after the lockfile correction. The hosted behavioral rerun on the same corrected lockfile remains visible on PR #21. [Hosted behavioral rerun](https://github.com/aodl/JUPITER_FAUCET_SUITE/actions/runs/46483576753)
