# Local Semble search

From the checkout root, use [Semble](https://github.com/MinishLab/semble) for
behavior searches such as the following. Replace the example with your query.

```sh
uvx --python 3.12 --from 'semble==0.8.0' semble search \
  'increase or decrease how many units of a grocery item are selected' . \
  --top-k 3 --max-snippet-lines 8 --format text
```

The command requires [uv](https://docs.astral.sh/uv/getting-started/installation/).
On first use it downloads the tool and its public embedding model and builds a
local index for this checkout. Give it a local path. The example returns up to
three code excerpts of eight lines each. Verify the candidate against the
current source. Use JCodeMunch for callers, references and impact once the
symbol is identified. If setup is unavailable or the hits miss the behavior,
continue with a targeted local search.

## Check after a search tool upgrade

Run the example from a checkout containing local worktrees. Look for
`QuantityControl` in `apps/nemlig-assistant/src/picker/components/product.tsx`
among the three results. The root `.sembleignore` excludes sibling checkouts
under `.worktrees/`. Verify the handoff with JCodeMunch's `find_references`
for `QuantityControl`: expect the component barrel and the viewer page.
In a fresh trusted Codex session, a direct `rg QuantityControl apps` should
return the upstream hook's deny decision when this checkout is indexed.
