# Update impact

Options: `[base revision] [head revision]`

1. Call `playermind_impact`. With one argument, pass it as `base`; with two, `base` and `head`. With none, it compares the last commit with the current files.
2. Lead with the verdict: did the update fix more than it broke? Then new security findings, other new high-impact findings, broken requires, economy changes, and the systems touched.
3. This is static and calculated. Say what would confirm it: `/playermind:verify` (with the creator's own tests if they have them), then replaying the touched journeys in Studio.
