# Direct pool-initialization evidence

The Worker recognizes a deliberately bounded set of direct on-chain pool creation instructions. It does not claim comprehensive Solana DEX coverage.

## Supported variants

| Protocol | Program | Instructions | Pool account | Mint accounts |
|---|---|---|---:|---:|
| Raydium CPMM | `CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C` | `initialize`, `initialize_v2` | 3 | 4, 5 |
| Raydium CLMM | `CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK` | `create_pool` | 2 | 3, 4 |
| Meteora DLMM | `LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo` | `initialize_lb_pair`, `initialize_lb_pair2`, `initialize_customizable_permissionless_lb_pair`, `initialize_customizable_permissionless_lb_pair2` | 0 | 2, 3 |

The parser checks both the program ID and the eight-byte Anchor discriminator before reading account positions. It supports parsed account-address arrays and compiled account-index arrays. Unknown instructions and mismatched program/discriminator combinations are ignored.

## Collection behavior

- Direct program scans use per-program signature cursors to catch up between previously observed signatures.
- The first run establishes a recent baseline; it does not claim to backfill the entire historical program ledger.
- Temporarily unavailable transaction payloads are retried. After three failed retrieval attempts, the scan records the gap as unavailable and advances rather than silently pretending the transaction was parsed.
- Matching events are stored idempotently by transaction signature, pool address and instruction name.
- Read-only event history is exposed through `GET /api/research/pool-creations`.

## Evidence boundaries

- This is instruction evidence, not proof that a pool remains active, has usable liquidity, or is routable.
- Pool and mint addresses are taken from instruction account positions. Creator attribution is not inferred from a generic signer position.
- A transaction may contain multiple matching instructions; each is returned separately.
- Unsupported families include Raydium AMM v4 and LaunchLab, Meteora DAMM/DBC, Orca and other pool programs. Add parsers only with current official IDL/program documentation and known-good transaction fixtures; do not guess binary layouts.

## References

- Raydium canonical program addresses: https://docs.raydium.io/reference/program-addresses
- Raydium CPMM instruction account ordering and discriminators: https://github.com/raydium-io/raydium-docs-v1/blob/main/products/cpmm/instructions.mdx
- Raydium CLMM official IDL: https://github.com/raydium-io/raydium-clmm/blob/master/programs/amm/src/lib.rs
- Meteora DLMM program ID and official IDL: https://github.com/MeteoraAg/dlmm-sdk/blob/main/idls/dlmm.json
- Meteora DLMM pool initialization instruction families: https://docs.meteora.ag/developer-guides/dlmm/program/instructions
