# Direct pool-initialization evidence

This module recognizes a deliberately narrow set of direct on-chain pool creation instructions. It does not claim comprehensive Solana DEX coverage.

## Supported variants

| Protocol | Program | Instructions | Pool account | Mint accounts |
|---|---|---|---:|---:|
| Raydium CPMM | `CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C` | `initialize`, `initialize_v2` | 3 | 4, 5 |
| Meteora DLMM | `LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo` | `initialize_lb_pair`, `initialize_lb_pair2`, `initialize_customizable_permissionless_lb_pair`, `initialize_customizable_permissionless_lb_pair2` | 0 | 2, 3 |

The parser checks both the program ID and the eight-byte Anchor discriminator before reading account positions. It supports parsed account-address arrays and compiled account-index arrays. Unknown instructions and mismatched program/discriminator combinations are ignored.

## Evidence boundaries

- This is instruction evidence, not proof that the pool remains active, has usable liquidity, or is routable.
- Pool and mint addresses are taken from instruction account positions. Creator attribution is not inferred from a generic signer position.
- A transaction may contain multiple matching instructions; each is returned separately.
- This does not yet cover Raydium AMM v4, CLMM, LaunchLab, Meteora DAMM/DBC, Orca, or other pool families.
- A future parser must be added only with current official IDL/program documentation and known-good transaction fixtures. Do not guess binary layouts.

## References

- Raydium canonical program addresses and CPMM program ID: https://docs.raydium.io/reference/program-addresses
- Raydium CPMM instruction account ordering and discriminators: https://github.com/raydium-io/raydium-docs-v1/blob/main/products/cpmm/instructions.mdx
- Meteora DLMM program ID and official IDL: https://github.com/MeteoraAg/dlmm-sdk/blob/main/idls/dlmm.json
- Meteora DLMM pool initialization instruction families: https://docs.meteora.ag/developer-guides/dlmm/program/instructions

