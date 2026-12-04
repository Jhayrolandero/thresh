## Agent skills

### Issue tracker

GitHub issues on Jhayrolandero/treasury-steward, board "treasury-steward". See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. See `docs/agents/domain.md`.

## Product docs

`docs/product/` holds the approved brief; it is the source of truth (see `docs/product/STATUS.md`).

## Hackathon rules that bind every change

- Never commit an API key or a keypair. `.env` and `.keys/` are gitignored; share `.env.example` only. A leaked key disqualifies the entry.
- Never show fabricated results. Recorded data must be labelled as recorded, with its date.
- Show "Data by CoinGecko API" wherever CoinGecko data appears.

## Code structure & quality

Three concerns: where code lives (structure), how code is written (quality), and how often to check it (verification). All three are judgment calls — favor clarity over dogma.

### 1. Structure: feature-first

Decision rule: name folders after what the user/system does (treasury-watch, rules, alerts, agent), never after a screen/route/table (dashboard_page, home_screen). If you're about to create a folder named after a page, stop and rename it around the capability.

```
src
├── app/                    # Next.js App Router routes only: thin, they call into features
├── common/ constants/ exceptions/ config/ routing/ utils/   # shared — see rule below
└── features/
    └── <feature>/
        ├── domain/         # entities, business rules — no framework/DB/UI imports, depends on nothing
        ├── data/           # repositories, DB/HTTP clients, DTOs — depends on domain
        ├── application/    # use-cases/services orchestrating logic — depends on domain+data
        └── presentation/   # components, route handlers, views — depends on application
```

Mirror under `test/`. Create only the sub-folders you need now; add more as files appear. Build outward: domain → data → application → presentation.

Shared folders (common, utils, ...): add something only if ≥2 features use it right now. Otherwise it belongs inside the one feature that uses it. If shared by only 2 of many features, consider whether it's really a third feature's concern instead.

Cross-feature dependencies are fine (alerts → agent). Feature-first is about ownership/colocation, not isolation.

Structure red flags: top-level models/ services/ repositories/ outside features/ (layer-first crept back in); a feature named after a page; common/utils growing faster than any real feature; one feature's presentation ballooning (split into sub-feature folders instead of a new top-level feature).

### 2. Quality: DRY / SOLID / RMTS

Core principle: optimize for the next reader. Premature abstraction is worse than a little duplication — wait for the Rule of Three before extracting. Don't over-apply to prototypes/throwaway scripts.

DRY — one authoritative source per piece of knowledge (not per look-alike text). Duplicated logic → extract a function. Duplicated constants → single config source. Two blocks that look alike but change for different reasons should stay separate.

SOLID (smell → fix):

| Principle | Smell | Fix |
|---|---|---|
| Single Responsibility | "and" needed to describe the class | one reason to change per unit |
| Open/Closed | editing a switch/if-chain for every new case | polymorphism/strategy map, extend without editing |
| Liskov Substitution | subclass breaks/throws via base type | subtypes honor the base contract |
| Interface Segregation | implementers stub unused methods | many small interfaces > one fat one |
| Dependency Inversion | logic directly news a concrete dep | inject abstractions — enables testing/swapping |

RMTS:

- **Reusable** — pure units, clear in/out, no hidden globals; parameterize, don't hardcode.
- **Maintainable** — small functions, shallow nesting, names that read clearly, comments explain why.
- **Testable** — inject dependencies (no hidden new/singleton/clock/network in logic); if you can't unit-test without infra, the design is too coupled.
- **Scalable** — no O(n²) where O(n) works, no query-in-a-loop (N+1), paginate large sets, stateless services. Optimize only against a named, measured bottleneck — not "might get big."

Workflow: (1) name the unit's one responsibility — can't? split it. (2) spot duplicated knowledge → extract after 3rd occurrence. (3) find concrete deps in logic → inject them. (4) ask "how would I unit-test this?" — can't without DB/network/clock → decouple. (5) scan for loops-over-data, queries-in-loops, unbounded result sets.

Quality red flags: function >~50 lines or nested 4+ deep; "and" in a class's description; copy-paste with a one-word change; can't unit-test without spinning up infra; same `if (type===...)` chain repeated in multiple places; a query inside a loop; hardcoded `new Service()`.

### 3. Verification: narrow by default

Decision rule: run the smallest check that can fail for the reason you care about. A full suite is a gate, not a heartbeat.

While working — targeted only:

```
pnpm test -- test/path/to/the.spec.ts      # the spec you are driving, by path
pnpm exec eslint --fix <the files you touched>   # not `pnpm lint`
```

Type-check when you changed a type, a schema, or a signature — not after every edit.

Run the full suite at gates, and say the result out loud:

- before committing a task's work, when that task touched shared code (schema, a widely imported module);
- before opening a PR, or claiming the work is done.

A purely additive new file with its own spec does not need the full suite to be committed. Something that edits an existing service, prompt, or schema does.

Lint: fix the files you touched. Pre-existing failures elsewhere are not yours to fix mid-task — say they were already failing rather than quietly widening the change.

Never report a suite as passing without having run it in that state. "Tests passed earlier" is not a result.

### 4. UI design

The approved brief in `docs/product/` and the screen sketches on the Claude Design canvas (https://claude.ai/artifact/Qft1wke5FpgfCpmvuuxA23) are the source of truth for the UI. Copy the chosen sketch 1:1; don't restyle it.
