# Jupiter Memo Tracker gallery candidate

The dedicated certified Memo Tracker is a presentation shell and a Network Nexus adapter around Jupiter's shared tracker. The dedicated selector route has been removed. The full site continues to use the existing controller and supports its established canister, raw ICP and neuron hash routes. Independent tracker instances accept a configured subject or a typed canister connection. The standalone tracker retains manual entry.

Thumbnail presentation uses the same cycles chart renderer as the full view. It loads a signed Historian overview and at most one month history page. The full month view reuses a complete page and its original observation times, then loads full tracker details. Broader ranges and a truncated page use the existing history loader. A balance sample older than 14 days is marked stale. The display distinguishes untracked canisters, missing retained samples and unavailable sources.

## Test environment

The exact frontend package in the [manifest](manifest.json) was installed in place on `gvey7-gyaaa-aaaar-qb4fq-cai` by 20:00:17 UTC on 30 November 2026. The canister returned the installed package digest and the same controller and management settings. Both before and after placement is Fiduciary subnet `pzp6e-ekpqk-3c5x7-2h6so-njoeq-mt45d-h3h6c-q3mxf-vpeq5-fk5o7-yae`. The install window used 29,587,720,876 cycles including idle expenditure. The test frontend retained 48,271,418,979,590 liquid cycles.

A pre-upgrade snapshot of the test canister is retained under `00000000000000000000000002300f0b0101`. It was taken on the preceding module `4b1d0d6f691a3f8bbe46affa4dd5e1be9a3b8d8ea8d0431f31ac559acd1ec6b1`. Loading it would restore that test frontend's execution state. The snapshot was listed after the backup, and no recovery was needed. On a disposable replica, the candidate was separately upgraded and rolled back using the exact production predecessor `8831f1d572a2de437a8f2076bd146bf2ace14b332fa8ff6e6a0abb74dbef5715`.

- [Test frontend](https://gvey7-gyaaa-aaaar-qb4fq-cai.icp.net/)
- [Live Memo Tracker example](https://gvey7-gyaaa-aaaar-qb4fq-cai.icp.net/memo-tracker?canister=ss2fx-dyaaa-aaaar-qacoq-cai&range=month)
- [Live test screenshot](evidence/test-tracker.png)
- [Gateway certificate verification](evidence/test-certified.log)
- [Installation and snapshot record](evidence/test-install.log)
- [Exact disposable upgrade and rollback](evidence/exact-upgrade-rollback.log)
- [Composed gallery screenshots and source counts](https://github.com/aodl/Network_Nexus/tree/ebbb2c891c427b9f106156684e8116e78ad0755c/docs/release-candidates/jupiter-fleet-gallery)

The canonical test origin served certificate v2 for the site, tracker, tracker script and stylesheet, and a certified 404 for the removed selector. The tracker document permits embedding from the exact Network Nexus origin. The ordinary Jupiter site retains its own frame policy. The live test observed a balance chart and Historian probe provenance with signed source reads. A disposable browser additionally exercised multiple subjects, rapid replacement, refresh recovery and unauthorized embedding refusal.

## Package and production gate

Rebuild at the manifest runtime revision with its pinned `ASSET_VERSION` and `SOURCE_DATE_EPOCH` using `./tools/scripts/build-canister jupiter-faucet-frontend`. Both compressed and uncompressed digests reproduced. The accepted lock correction remains in use. The full local dependency security gate, focused full-site browser compatibility, 19 Rust certification tests and 501 frontend unit tests passed. Two frontend unit tests skipped as configured.

Production remains at the owner release gate. The production frontend still reports the exact preceding digest. The owner-controlled deployment must use the reviewed frontend package and retain the [recovered exact preceding artifact](../nexus-memo-tracker/simplification-and-rollback.md) for rollback. The corresponding Network Nexus production host installation follows separate review and the owner's Jupiter frontend deployment.
