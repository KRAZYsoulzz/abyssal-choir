# ABYSSAL CHOIR

A museum-grade interactive artificial-life aquarium uniting a **WebGL2 Navier-Stokes fluid solver**, **evolving neural-network bioluminescent organisms**, and a **100% procedural Web Audio generative soundscape**.

## Architecture

- **`src/sim/fluidField.ts`** — Coupled 2D incompressible Navier-Stokes + advection-diffusion field (velocity, vorticity confinement, Jacobi pressure projection, nutrient clouds, pheromones, thermal plumes).
- **`src/render/fluidWebGL.ts`** — Multi-pass WebGL2 GPU fluid dynamics (`RGBA16F` half-float FBOs), vorticity confinement, pressure projection, semi-Lagrangian dye trails, multi-pass Gaussian bloom, animated caustics, and camera-aligned ecological compositing.
- **`src/sim/genome.ts` & `src/sim/neuralNet.ts`** — Evolvable morphological & behavioral genome driving a live 12→10→5 neural network per organism, genetic crossover, mutation, speciation distance, and Specimen Card JSON serialization.
- **`src/sim/ecosystem.ts` & `src/sim/biomes.ts`** — Artificial life engine with articulated spine kinematics, spatial hashing, grazing, predation, mitosis & sexual crossover, phylogenetic clade tracking, Field Notes log, and 4 tuned biomes (*Tidepool Genesis*, *Predator Abyss*, *Thermal Vent Bloom*, *Harmonic Reef*).
- **`src/audio/soundscape.ts`** — Procedural Web Audio synthesizer featuring Crystalline FM chimes, Karplus-Strong plucked strings, Abyssal Cello swells, Harmonic Bells, 4-second synthetic underwater convolution reverb, stereo ping-pong delay, and fluid-reactive ocean ambience.
- **`src/ui/`** — Live animated Neural Network visualizer, Phylogenetic Tree & Trophic Biomass charts, and interactive Gene Lab Splicer with live swimming Petri-Dish preview.

## Controls & Hidden Interactions

- **1–6**: Switch tools (`Stir`, `Nutrients`, `Thermal`, `Lure`, `Shockwave`, `Seed`)
- **Thermal Tool + Right-Click / Alt-Click**: Spawn a **Cold Abyssal Eddy** (sinking current) instead of a warm hydrothermal plume
- **Click any organism**: Smoothly lock **Microscope Mode** to inspect its sensory cone, live firing neural network, and **Solo Musical Voice**
- **Scroll wheel / Space + drag / 0**: Zoom, pan, and reset camera view
- **E / G / A / M / P / H**: Toggle Phylogeny, Gene Lab, Audio panel, Mute, Pause, and **Cinematic Mode**

## Development & Testing

```bash
npm install
npm run dev      # Start Vite dev server on port 5173
npm test         # Run unit tests & multi-thousand-tick ecological soak tests
npm run build    # TypeScript check + production bundle
```
