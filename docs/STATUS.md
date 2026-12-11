# Implementation status

Last updated: 2026-12-11. Section numbers refer to the EVOLUTION master specification.

## Completed

**Simulation core (§07, §10–§19)**
- Fixed-timestep (1/60 s) simulation in a Web Worker, deterministic for a given seed (sfc32 PRNG whose state is saved).
- Articulated capsule bodies with revolute joints, PD motors with genetic torque limits, soft joint limits, and an implicit anisotropic drag model. There is no gravity or ground friction, so propulsion only happens by pushing against the medium.
- Four founding body plans (vermiform, radial, bilateral, asymmetric) with mirror-linked limbs.
- Recurrent tanh controller at 15 Hz. Joint angle sensors and motor outputs are wired by segment id, so the brain stays aligned with the body when segments are added or removed. Optional Hebbian plasticity, which is not inherited.
- Senses (24 base inputs plus one angle sensor per joint): left, centre and right vision sectors for food and organisms, with rocks blocking line of sight; kin and relative size of the nearest organism; left/right chemical gradient and conspecific scent; temperature, terrain resistance, toxin and light; head and body touch; and internal state (energy, health, age, speed, spin, two oscillators).
- Metabolism: basal rate scaled by mass^0.75, mechanical work, neural upkeep per connection, sensor and defence upkeep, temperature and toxicity stress, starvation, and age-related mortality. All energy flows are tracked in a ledger.
- Resources: logistic plant growth limited by fertility, moisture and temperature; carcasses decay into soil fertility; predation needs head contact and carnivory.
- Reproduction: asexual by default, with sexual crossover as an option (compatible genes only). The parent pays investment plus construction cost and is refused if left below 25% reserve. There is a population ceiling that the HUD reports as a computational limit.
- Mutation: parametric (Gaussian, scaled by rate and intensity), structural (add a segment, remove a terminal segment, add or remove a hidden neuron, toggle connections, break symmetry) and rare major mutations (remodel a whole limb, rewire the motor mapping). Every mutation is recorded on the offspring.
- Species: threshold clustering on morphology, neural and parameter distance. Records keep founder, peak, extinction and parent cluster.
- World: elevation, moisture, temperature, fertility, resistance, toxicity, rocks, water, day and night, seasons, and nine event types (drought, heatwave, cold snap, bloom, toxic bloom, flood, obstacle, fragmentation, depletion).
- Two modes (§20): Ecosystem, and the Evolution laboratory with tournament selection, elitism, three objectives (distance, efficiency, target) and spin and energy penalties. The best laboratory organism can be released into a new ecosystem.
- All eight presets from Appendix A, including AFTERMATH's scheduled drought and cold snap.

**Interface (§04–§06, §09, §13, §24–§28)**
- Cinematic intro that uses the live simulation (the close-up stays centred on the chosen organism and scales down on small screens), with three entry points. It can be skipped with `Esc`, `Enter` or the Skip button, and a "skip next time" option appears for repeat visitors.
- Smoothed camera with zoom toward the cursor, follow mode, focus and overview. Rendering has three levels of detail.
- Inspector with Overview (energy budget), Anatomy (rest-pose diagram with overlays and a segment table), Brain (live network with hover and pin, history sparkline, joint and sensor highlighting in the world, freeze, recurrent toggle, parent diff) and Genome (biological genes, mutations, comparison with the parent, export, spawn copy).
- Tools: resource, terrain and temperature brushes, the organism tool (random, clone, saved genome), region selection with a comparison card, measurement, and environmental events. An intervention timeline can be exported.
- Analytics: population, physical, environmental, genetic, mortality, stacked species, and the energy ledger. Charts support time windows, CSV export, and comparison against a saved experiment.
- Evolutionary history: family tree (collapse, filter, silhouettes), cluster tree, morphological record and trait history.
- Hall of specimens (bookmarks persist across experiments), a genome editor that marks organisms as engineered, help with model notes, onboarding, observation mode, and a diagnostics overlay.
- Eight overlays: natural, energy, genetic, physical, ecological (with a field selector), neural, lineage and trail.

**Persistence (§29)**
- IndexedDB saves, gzip-compressed where the browser supports it. There are at most 12 saves; the oldest autosaves are evicted first, and autosave runs every 90 s.
- Saves are versioned (`evolution-experiment`, v1). Newer versions and corrupted files are rejected with a readable message.
- Saves restore exactly: genomes, world fields, each organism's runtime state (including contact state) and the maintenance RNG are stored at full precision, so a loaded experiment continues identically to the one that was saved.
- JSON export and import of experiments and genomes.
- **Replay of significant moments** (Appendix D): when a new cluster forms, a body form spreads, a cluster goes extinct or a generation milestone is reached, the worker stores a gzip-compressed snapshot (at most one per 45 simulated seconds; the first plus the 9 most recent are kept). Moments are also written to IndexedDB, tagged with a run id that is created when an experiment starts and carried in its saves, so continuing a saved run after a page reload brings its moments back. At most 30 are stored across all runs, oldest first out. Checked in a browser: capture, revisit, reload, Continue observation, and the moment is listed again. The Laboratory timeline lists them with **Revisit**, which saves the current experiment first and then restores the exact state at that moment. Physics is never reversed. Revisiting keeps the earlier moments of the same run.
- **Morphological innovation tracker** (Appendix D): every organism has a body-form signature (segment count, branch points, depth). A form never seen before in the experiment is announced once, and only after it has spread to 12 living carriers. It appears as a short notice, a timeline entry and a teal chart annotation, and its originating organism is preserved in the ancestry. Founder forms and hand-made organisms don't count. This is deliberately conservative: GENESIS seed `probe-1` produced no announcement in 900 s. A unit test checks that nothing is reported at 11 carriers, one report at 12, and none after.
- **Ecosystem sound** (Appendix D, off by default; speaker button in the bottom bar): a quiet generative soundscape. Drone pitch follows mean temperature, brightness follows plant biomass relative to capacity (dimmer at night), level follows population size, and a water bed follows mean motor effort. Soft bell tones mark actual births (at most 3 per second) and muted low tones mark deaths. A browser test checks that it starts and stops without errors, but it has not been listened to in this environment.
- **Limb duplication** (a rare major mutation): a segment and everything attached to it is copied onto the same parent, either as a mirror-image partner or as a serial repeat at a different attachment point. The copy's motor output and joint-sense wiring are copied from the original (sign-flipped for a mirror copy), so a new limb starts out moving like an existing one instead of flailing at random. In GENESIS (seed `probe-1`) about 8 births in 600 s carry one; most are lost, as expected for large mutations.
- **Developmental growth** (opt-in, Laboratory → Developmental growth): offspring are born at 60% linear size (36% mass) and grow in 5% steps toward adult size as they approach maturity. Each step pays construction cost for the added mass, and only when the organism has more than 30% reserve, so starving juveniles stay small. Muscles, mass, storage, metabolism and upkeep all scale with size, and an organism cannot reproduce until it is fully grown. Investment at birth is capped to what the small body can store. GENESIS with growth on sustains itself over 600 s (it dips to about 80 organisms and recovers). Off by default, so existing experiments are unchanged.
- **Live counterfactual experiments** (Appendix D): *Fork* saves the current state and keeps running it unchanged in a second, headless worker (branch A), kept at the same simulated time as the experiment you continue in (branch B). After you change a parameter in branch B, Observation overlays branch A as dashed lines, and the comparison table highlights the changed settings. Because the simulation is deterministic, any difference comes only from the change. A browser test pauses branch B, lets branch A catch up, and checks that populations are identical when nothing was changed. Branch A uses a second CPU core; at high speeds with large populations it can fall behind, and the bottom bar shows by how much.

## Verified mechanics (automated tests, `npm test`: 50 passing)

- **Physics:** segments stay connected under actuation; the centre of mass cannot move without the medium; a travelling wave produces net displacement through anisotropy while isotropic drag gives much less; motor torque is clamped; NaN states are recovered; joints stay closed (under 1.5 units) for organisms in a deliberately crowded world. Joints are re-closed after contact resolution, so in a 320-organism ecosystem the largest gap is about 0.3 units (it was 6 before).
- **Genetics:** random genomes of all four plans are valid; 300 generations of heavy mutation stay valid and within range with the brain kept in sync; parents are never modified; zero mutation copies exactly; genetic distance is zero to self, symmetric and grows with divergence; crossover only uses parental genes; serialization is lossless; founders of all four body plans start in the same size range (mean mass within 15%); limb duplication gives the copy new ids and the original's motor wiring (negated for a mirror copy) and keeps genomes valid.
- **Neural:** outputs stay bounded under extreme input; identical genomes and inputs give identical outputs; masked connections contribute nothing; unknown labels are ignored safely; plasticity changes behaviour while staying bounded.
- **Metabolism:** energy falls through living and moving; with no food, total energy never rises (no free-energy loop); grazing removes plant biomass compared with an identical world without consumers; reproduction deducts exactly investment plus construction; reproduction is refused at low reserve; starvation happens and is recorded as the cause of death; with developmental growth on, offspring are born at 60% size, never breed while juvenile, stay connected as they regrow, and their growth state survives a save bit for bit.
- **Evolution:** lab fitness equals the independently measured centre-of-mass displacement; selection improves the best displacement over 12 generations; the HUD population matches the real population; ancestry records match organisms and generations increase along lineages.
- **Persistence:** save and load continue bit for bit identically across the 30 s maintenance pass; every numeric field of every restored organism matches the live one (three seeds; this test caught unsaved contact state); non-experiment and newer-version files are rejected; eviction keeps at most 12 saves (oldest autosaves first); a save stays bounded in size.
- **Engine:** no NaN state, determinism for a given seed, energy never above capacity, lab generations advance, plant biomass stays within carrying capacity, history compaction stays bounded.

**Preset runs** (headless, 300–900 simulated seconds): GENESIS, FROST, SCARCITY, THE DIVIDE, ARCHIPELAGO and AFTERMATH all sustain themselves without relying on immigration. SCARCITY was retuned after it collapsed to the immigration floor; it now goes through a hard bottleneck (about 17 organisms) and recovers. ARCHIPELAGO was retuned after its boom-and-bust cycles hit the floor; it now cycles between about 75 and 320. AFTERMATH survives its scheduled drought.

**Browser UI tests** (`npm run test:ui`, 13 passing): the intro is skippable with Escape; the clock advances with no panels open; Space pauses and resumes; `+`/`-` change speed; number keys switch overlays; toolbar panels open and close with Escape; typing in a text field does not trigger shortcuts; selecting an organism shows its real specimen code and status, and Escape clears it; importing a corrupted file shows a readable error; a counterfactual fork runs branch A live, identical to branch B while nothing has changed, and shows it in Observation; significant moments are captured, written to IndexedDB, and can be revisited; the ecosystem sound is off by default and toggles cleanly; no uncaught page errors.

**Verified manually in a headless browser** (`scripts/shot.mjs`, `scripts/tour.mjs`): the intro, onboarding, inspector tabs, every panel, the events popover, the ecological overlay, the experiment picker, and lab mode. No console errors were logged.

## Measurements

These were measured in Node on the development container. A desktop browser worker performs similarly.

| Population | ms per step | Max sustainable speed | Save (raw JSON) | Save (gzip, as stored) |
| --- | --- | --- | --- | --- |
| 80 | 0.7 | ~24× | 3.0 MB | — |
| 160 | 1.9 | ~9× | 4.7 MB | — |
| 320 (ceiling) | 1.8–2.3 | ~7–9× | 6.2 MB | 2.5 MB |

In headless Chrome with software GL, the app reached about 4–5× at 320 organisms, and the HUD reported the shortfall. Physics (contacts plus joint solving) is about 60% of step time, and sensing plus neural is about 15%.

A long run of GENESIS (seed `probe-1`, 900 simulated seconds) produced real consumer–resource cycles. The population rose to the ceiling, grazed plant biomass down from 260k to 40k, crashed to about 106, recovered, and repeated. Generation 15 was reached and mean swimming speed rose from 3.4 to 5.0. Clusters fell from 8 to 1 as one lineage swept.

## Partially implemented

- **Species diversity over long runs:** early competition is strong. Within about 10 minutes, the fastest and earliest-breeding founder lineage usually dominates (r-selection in boom-and-bust cycles). Diversity then comes back through radiation. In GENESIS seed `probe-1` over 1,800 s (`npx tsx scripts/species-probe.ts`), two founder lineages coexisted for the whole run, and both split into daughter clusters, giving 6 living clusters at 30 minutes. The cluster threshold is 0.30 (0.42 was too high for any split within 10 minutes). Representatives are random current members, as in NEAT; a medoid was tried and suppressed speciation. Stronger niches, such as temperature specialisation, would help more founders survive the first sweep. The north–south temperature gradient was doubled toward that, though it hasn't changed the early outcome yet.
- **Body-plan sweep, measured** (`npx tsx scripts/lineage-probe.ts genesis 900 <seed>`): in GENESIS the vermiform plan replaces the other three by about 450–600 s on every seed tried. Founder lineages fall from about 140 to 4–8 by 900 s, with the largest holding 26–46% of the population. Two causes were tested:
  - *Founder size bias (fixed).* Vermiform templates were about 40% heavier than the others, and bigger bodies store more energy per unit of basal metabolism, so they won the first famine. Founders of every plan are now scaled into the same 5–8 mass range. Populations stay larger through the first crash (GENESIS no longer drops below about 250 in 600 s), and all presets still sustain themselves. Vermiforms still sweep, so their advantage is mostly the physics: an elongated chain turns anisotropic drag into thrust most easily.
  - *Crowding disease (tried, reverted).* An upkeep that grows with the number of same-cluster neighbours, which penalises a dominant cluster, did not change the sweep at two strengths across two seeds, so it was not kept.
  - *Thicket snagging (tried, reverted).* Extra drag in dense vegetation for bodies that extend far from the head (vermiforms reach about 46 units, the other plans 17–21) did not change the sweep either, even at three times the vegetation drag.
  - *Steering.* In the first 120 s no plan steers: the cosine between heading and direction of travel is about 0 for radial, bilateral and asymmetric bodies, and −0.23 for vermiforms (they tend to swim tail first). The fraction of time spent feeding is similar for all plans (0.21–0.25). The advantage therefore isn't better foraging. It is intake. In the first 60 s (seed `probe-1`, 40 founders per plan) vermiforms had 81 births against 16–30 for the other plans. Their running costs were the same (about 0.9–1.0 energy/s), but they ate about 40% more while spending a similar share of time feeding. A head at the front of a moving chain keeps reaching ungrazed cells, while a compact body tends to graze where it has already been.
- **Predation:** one progenitor lineage now starts omnivorous so carnivory is present from the start. Bites need head contact and a feeding signal, so predation stays rare (in GENESIS about 0.1% of energy intake over 900 s). Evolved hunting would need stronger prey-tracking pressure.
- **Chemical communication:** organisms emit a signal that diffuses as scent and can be sensed, but no experiment shows evolved signalling behaviour yet.
- **Sexual reproduction** works and is tested for validity, but it is off by default and has not been studied over long runs.
- **Phones:** below 640 px wide, panels fill the screen next to the toolbar, charts stack in one column, tabs and the bottom bar scroll sideways, and the inspector becomes a bottom sheet. Pinch zoom and pan work. Checked in screenshots at 390×844; not tested on a real device.

## Known limitations

- The population ceiling (320 by default) is a computational limit, and booming populations reach it during growth phases. The HUD shows `CAP`, and its tooltip explains that reproduction is being delayed.
- The 2.5D world has no vertical dimension. Water and rocks change resistance and block movement, but organisms cannot climb.
- Saves are 2–3 MB each when compressed. Browsers without `CompressionStream` store raw JSON (about 6 MB at the ceiling).

## Remaining work

1. Help non-vermiform body plans survive the first sweep. Equal founder size and crowding disease were tested (see above). Thicket snagging was also tested. Vermiforms win on intake per unit of feeding time (see above). A fair counterweight would be one that rewards compact bodies for something real, such as defence against predators or turning in tight spaces.
2. Optimise physics further. Joint matrices, segment trig, the spatial grid and tight centroid bounding circles for the contact and obstacle broad phase are in place (each change was checked to give bit-identical results); what remains is genuine contact work (about 780 touching body pairs at 320 organisms, because populations clump). Options: fewer solver iterations for small bodies, sleeping contacts, or moving physics to WebAssembly. Target 10× at 320 organisms.
3. Developmental growth scales the whole body; adding new segments during development is not done.
4. Test on real phones and tablets.
