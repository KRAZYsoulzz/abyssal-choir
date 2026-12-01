# ABYSSAL CHOIR 3.0

A flagship, museum-grade interactive artificial-life aquarium uniting a **WebGL2 Navier-Stokes fluid solver**, **evolving neural-network bioluminescent organisms**, a **100% procedural Web Audio generative soundscape**, a **real-time coded 5-Act Cinematic Overture**, **Live Brain Surgery**, a **500-Generation Web Worker Evolution Chamber**, **Conductor Instruments**, **Room-Music Mic Reactivity**, and **3D Bathyscaphe Dive Mode**.

**Live App:** https://krazysoulzz.github.io/abyssal-choir/

## V3.0 Highlights

- **Real-Time 5-Act Coded Cinematic Overture (*First Light in the Abyss*)** — A ~46-second live choreographed film running on the real Navier-Stokes fluid & neural-life engines (never pre-rendered): colliding vortices, Microscope mind-reading PIP, Harmonic Gate & Kuramoto Choir Wave, Abyssal Leviathan ascent in 3D Bathyscaphe Dive, optional Web Speech narration, and one-click **Record Film Trailer** capture.
- **Interactive Museum Field Guide & Field Expedition** — 4-tab in-app guide (*What Is This?*, *Reading a Mind*, *Tools & Conductor*, *Science & Choir*), contextual tool hint bar, and a 6-step discovery checklist.
- **Live Brain Surgery** — Tap any synapse directly inside the Microscope neural graph to **Amplify → Invert → Sever → Rewire** its weight live, tap neurons to stimulate bias, or use **✦ Reward / Train** (Hebbian reinforcement) and **⚡ Mutate Brain**.
- **500-Generation Fast-Forward Evolution Chamber** — Runs real tournament natural selection (*Speed Demon*, *Apex Hunter*, *Firefly Choir*, *Abyssal Glider*) inside a background Web Worker at 60 FPS with a live fitness curve and one-click champion/shoal release.
- **Conductor Mode** — Place **Harmonic Gates** (`8`) that chime dual-interval chords when creatures swim through them and spinning **Vortex Turbines** (`9`) that pump continuous fluid currents.
- **Room-Music / Microphone Reactivity** — Real-time Web Audio FFT analyzer mapping room Bass, Mid, and Treble to hydrothermal plumes, swirling currents, and bioluminescent shimmer.
- **3D Bathyscaphe Dive Mode (`V`)** — Interactive orbiting 3D perspective reef projection with depth fog, volumetric god-rays, bathymetric seabed contours, 3D kelp/gates, and 3D organism picking.

## Core Architecture

- **`src/sim/fluidField.ts` & `src/render/fluidWebGL.ts`** — Coupled 2D incompressible Navier-Stokes + WebGL2 multi-pass GPU fluid solver (`RGBA16F` with automatic mobile `RGBA8` fallback), vorticity confinement, Jacobi pressure projection, multi-pass bloom, and organic caustics.
- **`src/sim/genome.ts`, `src/sim/neuralNet.ts`, `src/sim/ecosystem.ts`** — Evolvable morphological & behavioral genome driving a live 12→10→5 neural network per organism, spatial hashing, grazing, predation, mitosis & sexual crossover, Kuramoto bioluminescent phase coupling, Abyssal Leviathans, fluid-coupled seafloor flora, and phylogenetic clade tracking.
- **`src/sim/evolutionEngine.ts` & `src/workers/evolutionWorker.ts`** — Background Web Worker genetic algorithm engine for 500-generation tournament breeding.
- **`src/audio/soundscape.ts` & `src/audio/micReactive.ts`** — 100% procedural Web Audio synthesizer (Crystalline FM chimes, Karplus-Strong plucked strings, Abyssal Cello swells, Harmonic Bells, Leviathan Formant Whale Song, Conductor dual-interval Gate chimes, 4-second synthetic underwater convolution reverb, stereo ping-pong delay) + live microphone spectrum analyzer.
- **`src/render/dive3DRenderer.ts` & `src/ui/`** — 3D Bathyscaphe Dive perspective engine, Cinematic Overture director, interactive Brain Surgery neural canvas, Field Guide & Expedition tracker, Phylogeny/Biomass/Trait-Drift charts, and Gene Lab Specimen Splicer.

## Controls & Shortcuts

- **`1–9`**: Switch tools (`Stir`, `Nutrients`, `Thermal`, `Lure`, `Shockwave`, `Seed`, `Leviathan`, `Harmonic Gate`, `Vortex Turbine`)
- **Thermal + Right-Click / Alt-Click**: Spawn a **Cold Abyssal Eddy**
- **Click/Tap any organism**: Open **Microscope Mode** (Live Brain Surgery, Solo Voice, Pilot Organism, Force Mitosis)
- **`V`**: Toggle **3D Bathyscaphe Dive** (drag to orbit, tap any organism in 3D space)
- **`?` / `E` / `G` / `A` / `M` / `P` / `H`**: Field Guide, Evolution & Phylogeny, Gene Lab & 500-Gen Chamber, Audio & Mic, Mute, Pause, Cinematic Mode

## Development & Testing

```bash
npm install
npm run dev      # Start Vite dev server on port 5173
npm test         # Run unit tests & multi-thousand-tick ecological soak tests
npm run build    # TypeScript check + production bundle
```
