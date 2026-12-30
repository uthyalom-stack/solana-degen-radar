# Direct pool-initialization evidence

This module recognizes a deliberately narrow set of direct on-chain pool creation instructions. It does not claim comprehensive Solana DEX coverage.

| Protocol | Program | Instructions | Pool account | Mint accounts |
|---|---|---|---:|---:|
| Raydium CPMM | `CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C` | `initialize`, `initialize_v2` | 3 | 4, 5 |
| Meteora DLMM | `LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo` | `initialize_lb_pair`, `initialize_lb_pair2`, `initialize_customizable_permissionless_lb_pair`, `initialize_customizable_permissionless_lb_pair2` | 0 | 2, 3 |

The parser validates both program ID and eight-byte Anchor discriminator before reading account positions. It supports parsed account-address arrays and compiled account-index arrays. Unknown instructions and mismatched program/discriminator combinations are ignored.

## Evidence boundaries

- This is instruction evidence, not proof that a pool remains active, has usable liquidity, or is routable.
- Pool and mint addresses come from instruction account positions. Creator attribution is not inferred from a generic signer position.
- Each discovered event is persisted idempotently by signature, pool address, and instruction name.
- Scheduled discovery is bounded to a small recent signature sample per program. It is not a historical backfill or streaming indexer.
- This does not yet cover Raydium AMM v4, CLMM, LaunchLab, Meteora DAMM/DBC, Orca, or other pool families.

## References

- Raydium canonical program addresses: https://docs.raydium.io/reference/program-addresses
- Raydium CPMM instruction accounts/discriminators: https://github.com/raydium-io/raydium-docs-v1/blob/main/products/cpmm/instructions.mdx
- Meteora DLMM official IDL: https://github.com/MeteoraAg/dlmm-sdk/blob/main/idls/dlmm.json
- Meteora DLMM instruction families: https://docs.meteora.ag/developer-guides/dlmm/program/instructions
