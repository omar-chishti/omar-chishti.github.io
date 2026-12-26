# White Matter Tract Explorer

A 3D viewer of the brain's white-matter tracts. I built it in 2023 while working at the Department of Neurosurgery, Yale School of Medicine. It was used to teach medical students at Johns Hopkins.

**[omar-chishti.github.io](https://omar-chishti.github.io)**

![White Matter Tract Explorer](tractograms_final.png)

I processed Human Connectome Project diffusion MRI in DSI Studio. The page draws the tractography streamlines with [three.js](https://threejs.org/), in plain HTML, CSS and JavaScript with no build step. The 2023 version showed models I built in Blender; the tag `legacy-2025-11` keeps it.

`?tract=` links to one tract or several: [`?tract=af`](https://omar-chishti.github.io/?tract=af) opens the left arcuate fasciculus. [`?tract=slf+uf&brain=1`](https://omar-chishti.github.io/?tract=slf+uf&brain=1) opens two tracts inside the brain. Links to the 2023 version, such as `?tract=L_AF.glb`, still open the same tract.

## Run locally

    python3 tools/preview.py 8000

## Layout

- `index.html`, `app/`: the page, its styles and scripts
- `data/tracts.json`: names, groups, colours and captions
- `models/`: one `.fib` file of streamlines per bundle, and the brain surface
- `tools/`: the scripts that build `models/` from MRtrix `.tck` files, and the preview server
- `vendor/`: three.js and the ETbb typeface
- `demo.html`, `yale_brain_atlas_demo.html`, `legacy/`: two Yale Brain Atlas demos from 2023

## Rebuild the models

The `.tck` sources are not in this repository.

    TRACT_SOURCES=/path/to/tck node tools/build-all.mjs

## Credits

Tracts derive from [Human Connectome Project](https://www.humanconnectome.org/) data. three.js and ETbb are MIT-licensed, as is this repository.
