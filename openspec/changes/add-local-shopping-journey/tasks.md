## 1. Manual acceptance

- [x] 1.1 Provide independent adapter, MCP and widget checks and a root command for all three.
- [x] 1.2 Verify the optional native two-turn conversation and its widget handoff.
- [x] 1.3 Provide the opt-in real-account read profile and verify its offline safeguards.
- [x] 1.4 Run the combined deterministic smoke and confirm exact-draft readback.
- [x] 1.5 Verify cold and warm discovery through the optional local Wrangler profile on the integrated checkout.

## Observed evidence

The combined deterministic command passed all 91 provider checks, the host-neutral MCP journey, and the scripted Chrome edit with exact-draft readback. The signed-in Codex CLI selected `find_groceries`, `start_product_review` and `show_product_review` across the two Danish turns. Chrome rendered the actual show result. The widget edit and original-draft MCP readback both returned two units, with zero forbidden provider calls. Eight local provider/configuration checks passed. Real provider reads require selecting the operator profile.

NEM-CHATGPT-006 passed for local keyboard row actions and the quantity edit. NEM-CHATGPT-001 was not run in installed ChatGPT. NEM-CHATGPT-002 through 005, 007 and 008 are inapplicable to the successful temporary-draft scenario (recovery, submission, replacement or localization).

The optional local Wrangler profile built the image, passed Worker health and authenticated a signed MCP request. Docker launched the fixture container. The container answered its internal health check and the published sidecar port accepted TCP connections from both Mac and guest. Two authenticated discovery attempts returned HTTP 504 at about 86 seconds. That run ended before the protocol timings or draft readback could be verified.

## macOS/Colima acceptance

On 2026-12-02, `pnpm --filter nemlig-assistant journey:local` passed on integrated revision `0780dc2` with Wrangler 4.127.1 on macOS 13.7.8, Colima 0.10.3 and Docker Engine 29.5.2. The signed SDK discoveries returned HTTP 200. Durations are milliseconds and elapsed time is measured by the client.

| Run | Observed state | Authentication | Container readiness | MCP response headers | Elapsed |
| --- | --- | ---: | ---: | ---: | ---: |
| Integrated main | Cold | 42 | 9501 | 251 | 10138 |
| Integrated main | Warm | 2 | 0 | 43 | 117 |
| Cleanup fix `2e1378f` | Cold | 50 | 4727 | 196 | 5176 |
| Cleanup fix `2e1378f` | Warm | 1 | 0 | 35 | 92 |
| Integrated PR `9673b0e` | Cold | 16 | 2533 | 94 | 2751 |
| Integrated PR `9673b0e` | Warm | 3 | 0 | 15 | 48 |

Task 1.5 was reverified on 2026-12-02 at `9673b0e4590d905f89631b85ee5fc50e6abd7ef1`, which includes main `ee5aa48`. With Colima running, `pnpm --filter nemlig-assistant journey:local` exited successfully. Both signed discoveries and all seven draft journey operations returned HTTP 200. Exact-draft readback confirmed quantity two.

In all three runs the seven subsequent operations passed. The client listed tools, searched for the fixture milk, created and opened its draft, read the viewer resource, edited the quantity to two, and reopened the same draft with the edited context. The earlier HTTP 504s did not recur. Their cause remains unknown.


On the second run, Docker readback after command exit found zero containers or image tags belonging to that invocation. The [cleanup regression record](../../../.friction/archived/2026-12-02-local-journey-proxy-cleanup.md) describes the first run’s retained resources. The independent `pnpm nemlig:smoke:agent` command passed all 91 adapter checks, the HTTP MCP journey, and the Chrome widget edit with original-draft readback.
