# EVOLUTION

An artificial life laboratory that runs in the browser. Organisms with articulated bodies and recurrent neural controllers live in a 2.5D world. They swim by pushing against an anisotropic medium, eat, age, reproduce with mutation, and form genetic clusters. Nothing is scripted: any movement comes from a brain driving joint motors against a physical environment, and every chart shows measured simulation data.

No accounts, API keys or servers are needed. Everything runs on the client, and experiments are saved to the browser's IndexedDB.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run build` | Type-check (`tsc`) and produce a static build in `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm test` | Run the vitest suite (physics, genetics, neural, metabolism, evolution, persistence) |
| `npm run test:ui` | Browser UI tests (Playwright + local Chrome; run `npm run build` first; set `CHROME_PATH` if Chrome isn't at `/usr/bin/google-chrome`) |
| `npm run typecheck` | Type-check only |
| `npx tsx scripts/run.ts genesis 600` | Headless run of a preset for 600 simulated seconds, printing population statistics every 30 s |
| `npx tsx scripts/min-pop.ts frost probe-1 1300` | Lowest population a preset reaches and whether the immigration floor stepped in; run past 1,050 s to include the first winter |
| `npx tsx scripts/prof.ts` | Measure milliseconds per simulation step at the population ceiling |
| `npx tsx scripts/lineage-probe.ts genesis 900 <seed>` | Track how many founder lineages and body plans survive over a run |
| `npx tsx scripts/sexual-probe.ts <seed> sex\|asex` | Compare sexual and asexual reproduction over a long run |
| `node scripts/moments-reload.mjs` | Browser check that revisitable moments survive a page reload (needs `npm run build` and a local Chrome) |
| `node scripts/tour.mjs` / `node scripts/mobile.mjs` | Screenshot tours of the built app on desktop and phone (need `npm run preview` running and a local Chrome) |

Requires Node 20 or newer.

## Deploying to Vercel

The repository includes `vercel.json`, so no extra configuration is needed.

1. Push the repository to GitHub.
2. In Vercel, choose **Add New → Project** and import the repository.
3. Vercel detects Vite and uses `npm run build` with output directory `dist`. Leave the defaults and deploy.

Every push to `main` then redeploys automatically. The output is a fully static site, so any static host (Netlify, GitHub Pages, Cloudflare Pages) also works if you serve `dist/`.

## Using it

- **Begin experiment** starts the GENESIS preset. **Open laboratory** starts THE LONG WALK, a controlled locomotion experiment with an explicit fitness function.
- Click an organism to open the inspector, which has Overview, Anatomy, Brain (live neural activity) and Genome tabs.
- The left toolbar holds the brushes (resources, terrain, temperature), the organism tool, region selection, measurement and environmental events. Below them are the panels: Observation (charts), Evolutionary history, Laboratory and the Hall of specimens.
- **Laboratory → Conditions** has the experimental switches: mutation rate and intensity, structural mutations, sexual reproduction, Hebbian plasticity, developmental growth (offspring born small, with limb buds that grow out as they develop; birth size evolves), limb feathering (on by default; off, only undulating bodies swim well), rhythmic motor control (joints follow a built-in oscillation and the brain sets stroke strength), diffusing odour (smell reads food from about 100 units away), predation, plant supply, seasons and the computational limits. **Laboratory → Timeline** lists significant moments you can revisit; they are kept across page reloads.
- **Things to try** (also in the in-app Controls panel): fork GENESIS and turn off limb feathering to watch worms take over one branch; turn on developmental growth and watch birth size evolve; evolve chemotaxis in THE LONG WALK with the Reach a resource objective; follow a carnivore; breed a swimmer in THE LONG WALK and introduce it into an ecosystem.
- The bottom bar holds play/pause, speed, achieved speed, population, mean energy and the eight overlays.

Keyboard shortcuts: `Space` play/pause · `+`/`-` speed · `F` focus selection · `Esc` clear selection or close a panel · `R` reset camera · `1`–`8` overlays · `Tab` hide or show the interface · `H` observation mode · `` ` `` diagnostics.

## Architecture

```
src/
  sim/          simulation, runs inside a Web Worker (no DOM)
    engine.ts     Simulation: stepping, contacts, biology, labs (incl. paired chemotaxis trials), save/load
    body.ts       articulated capsule physics, PD joint motors, anisotropic drag, development
    patch.ts      compact parent-to-child genome differences for saves
    brain.ts      bounded recurrent tanh network with optional Hebbian plasticity
    organism.ts   sensing, thinking (optional rhythmic motor control), metabolism
    genome.ts     genes, architectures, validation, serialization
    mutation.ts   parametric/structural/major mutation, crossover, genetic distance
    world.ts      field grid: elevation, moisture, temperature, plants, meat, scent, rocks, events
    species.ts    threshold clustering into species
    ancestry.ts   bounded lineage records
    history.ts    bounded time series for analytics
    worker.ts     worker loop, frame packing, command handling
  render/       Canvas2D renderer, camera, terrain layers
  ui/           React components (shell, inspector, neural view, charts, panels, intro)
  persistence/  IndexedDB saves and specimens
tests/          vitest suites
docs/STATUS.md  implementation status, measurements, limitations
docs/CHANGELOG.md  what changed, by day
```

The simulation uses a fixed 1/60 s step. Higher speeds run more steps per second; steps never get longer. If the device can't keep up, the achieved speed is shown next to the requested one. Runs are deterministic for a given seed, and a saved experiment continues bit for bit identically after loading.

See [docs/STATUS.md](docs/STATUS.md) for what is complete, what has been verified, and known limitations.
