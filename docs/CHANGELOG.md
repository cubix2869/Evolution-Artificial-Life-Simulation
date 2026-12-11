# Changelog

Measurements and the reasoning behind each change are in [STATUS.md](STATUS.md).

## 2026-12-11

### Ecology and evolution
- **Body plans coexist.** Limbs feather on the return stroke (oar feathering), so limbed bodies can row. Before this, only worm-like undulation swam well and vermiforms replaced every other body plan within ten minutes in every run. Now 2–4 plans are usually still alive at 15 minutes, and which plan does best changes from seed to seed. Laboratory → Conditions → Limb feathering turns it off for comparison.
- **Chemotaxis evolves in the Laboratory.** Target trials now run each genome twice from mirrored starts and score the mean, and the target sits in a steeper cone of food. Before, a shared random start heading decided who won and the smell difference was tiny, so steering could never be selected. Now populations evolve to move 14–76 units up the gradient in a 20 s trial (from 0) in six of seven runs, and about 100 after 150 generations on the best seed. Switching off the smell senses abolishes it (approach falls to about 0), so it is genuinely smell-guided, and organisms turn to face the resource within 5–10 s. The behaviour does not yet carry over into ecosystems.
- **Rhythmic motor control** (opt-in): joints follow a built-in oscillation and the brain sets each joint's stroke strength.
- **Diffusing odour** (opt-in): smell picks up food from about 100 units away instead of only underfoot. It gives foragers a much stronger smell gradient, though steering hasn't evolved in ecosystems with it yet.
- **New charts:** population by founding body plan (Observation → Species); mean preferred temperature and temperature tolerance (Observation → Genetic and Evolutionary history → Trait history). In FROST, tolerance rises from about 0.35 to 0.46 through the first winter.
- **Predation that lasts:** every body plan gets an omnivorous ancestor, bites reach prey at the mouth, and bites are stronger. Carnivores now last 10–15 minutes at least, and on some seeds the full hour.
- **Climate drift** (GENESIS uses 0.5): slow warming and cooling cycles and recurring dry eras, so long runs keep changing.
- **Developmental growth** (opt-in): offspring are born small, with limb buds that grow out as they develop. Birth size is an evolvable gene, so lineages can trade many small, cheap offspring against fewer large ones. It shows in the inspector and in a Physical chart while growth is on.
- **Limb duplication:** a rare mutation that copies a whole limb together with its motor wiring.
- **Winter fixes:** FROST and SCARCITY could starve down to the immigration floor in their first winter, which earlier 10-minute checks never reached. Founders' preferred temperature now follows the world's climate, and both presets were retuned. FROST also regrows plants faster now (two of thirteen seeds had fallen to about 10 organisms). Every preset now gets through a full winter without immigrants (checked over 1,300 s on 4–13 seeds per preset).

### Interface
- **Smoother drawing.** Filling a high-DPI screen was the main cost of each frame. Terrain layers are pre-combined (plants with carrion, water with rocks), the vignette and night shading are CSS layers, and the render resolution adapts automatically when frames run slow (never below screen resolution on high-DPI displays). In headless Chrome with software rendering at a 2× pixel ratio, frames went from about 4 to 34–38 per second; at MAX simulation speed the view holds 60.
- **A prettier world.** Hillshaded relief, moss-green damp ground and visible plant cover, smooth shorelines with a soft shallow margin, rocks drawn as sharp vectors when zoomed in, grass tufts across plant cover when zoomed in, and grain that stays fine at any zoom. The interface eases in after the intro.
- **Easier to understand.** Controls & model notes opens with a guide to every tool, panel and view; each coloured view shows a small key explaining its colours; tooltips describe what things do in plain language; a one-time "Getting around" card appears after the intro; and Evolutionary history opens on a notable living lineage instead of an empty panel.
- Branch comparison (Observation) now shows the body-plan chart for both runs and lists the rule switches (limb feathering, developmental growth, rhythmic motor control) side by side.
- Revisitable moments survive page reloads.
- Accessibility: every icon button has a spoken name, keyboard focus is visible, tooltips appear on focus, notifications are announced, and reduced-motion is respected.
- Phones: the camera fills an upright screen, and the top bar keeps the clock visible.
- Fixed: after switching to a world of a different size (for example from an ecosystem to THE LONG WALK, or a custom world size), plants, carrion and overlays were drawn sheared across the map.
- Fixed: if every individual in a Laboratory generation died or was removed during its trial, the laboratory stopped with an empty arena. It now starts the generation again from fresh random genomes and notes it in the timeline.
- Fixed: turning on Hebbian plasticity made organisms stop moving within their lifetime, and GENESIS collapsed to the immigration floor. Learning now stays anchored to the inherited weights, populations stay viable with it on, and learned weights are saved with the experiment.
- Tooltips are no longer hidden under open panels. Chart axes are tidier. Carnivores' mandibles show at every zoom level.

### Saves and performance
- Saves are about half the size: a one-hour run is 10.6 MB raw and 2.7 MB compressed (it was about 20 MB and 3.4 MB). Dead ancestors are stored as changes from their parent's genome (save format v2; v1 files still load).
- A loaded run now continues with identical lineage records, as well as identical organisms.
- Physics is about 20% faster (fewer joint-solver iterations, tighter collision bounds, rock collisions skipped where a per-cell distance bound rules them out, cheaper sensing), with results checked to be unchanged.
- A 12-minute browser soak at MAX speed simulated 3 h 47 min of GENESIS (about 19× real time) with no errors and a steady interface heap.
- Memory stays flat over an hour (48 MB live heap).

### Tried and not kept (details in STATUS.md)
- Crowding disease, thicket drag, a gape limit on bites and grazing at limb tips, as ways to stop the worm sweep. Oar feathering fixed the real cause.
- A prey-bearing sense, a gentler plant penalty for omnivores, a square-root food sense, contrast-based smell, a two-hemisphere brain and a dedicated left-right turn command. None of them made carnivores last longer or got steering to evolve in the old target trials.
- Foraging chemotaxis trials (real running costs and starvation, so eating counts) and starting trials at half energy. Organisms learned to eat in the food cone, but populations released into an ecosystem crashed at least as hard as before.

### Tools
- `scripts/min-pop.ts` (lowest population through a winter), `scripts/long-run.ts`, `scripts/lineage-probe.ts`, `scripts/predation-probe.ts`, `scripts/signal-probe.ts`, `scripts/alarm-probe.ts` (alarm calls and responses to scent), `scripts/sexual-probe.ts`.
- Browser UI tests now also cover Laboratory trials (including switching to chemotaxis), saving and loading from the stored list, releasing a laboratory organism into an ecosystem, and exporting and re-importing an experiment file and the history CSV (18 tests).
- New unit tests for efficiency trials, the immigration floor, all nine environmental events, the brushes, the organism tool and cluster extinction records (71 tests).
