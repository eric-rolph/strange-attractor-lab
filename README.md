# Strange Attractor Laboratory

Four sliders reshape a strange attractor, a tangled shape drawn by feeding one pair of equations its own answers millions of times. It runs in the browser.

**[Open the live laboratory](https://strange-attractor-lab.ericrolph.workers.dev/)** or watch the video:

<a href="https://youtu.be/FJFmANohLs4" target="_blank">
  <img src="https://img.youtube.com/vi/FJFmANohLs4/maxresdefault.jpg" alt="The laboratory page: a glowing orange looped shape on black, with sliders and color buttons on the right. Opens the video on YouTube." width="600" />
</a>

You need a browser with `OffscreenCanvas`. The 3D view also needs WebGL 2.

## The equation

This is a De Jong attractor. The page opens with these values:

```text
x' = sin(1.51y) - cos(-1.54x)
y' = sin(1.36x) - cos(-1.75y)
```

A dedicated Web Worker runs the iterations and counts how often each pixel is hit. Brighter pixels were visited more often, on a logarithmic scale. The controls stay responsive while the image grows more detailed.

## Views and motion

| Control | What it does |
| --- | --- |
| **Field** | Shows the detailed 2D density image. |
| **Orbit** | Shows the path in 3D as a delay embedding: x, y and an earlier x. Drag to orbit, and use the wheel or trackpad to zoom. |
| **Morph changes** | Eases slider changes through the equations in between while the old shape fades. |
| **Auto journey** | Moves through five presets. Stop it at any point to explore by hand. |

If your system asks for reduced motion, Morph starts switched off and Orbit doesn't turn by itself.

**Export PNG** saves the current view.

## Analytical color

In Field view, lightness always shows visit density. Hue can show a second property of the same path:

| Color by | What the hue shows |
| --- | --- |
| **Density** | Visit frequency alone, in a warm sequential palette |
| **Speed** | The distance between one point and the next |
| **Curvature** | Left and right turns, in a diverging palette |
| **Direction** | The angle of travel, in a cyclic palette |

A legend under the image explains the current colors. The page also reports pixel coverage, a summary of the chosen property, the sampling rate, the two Lyapunov exponents and the Kaplan–Yorke dimension.

## Local development

You need [Node.js](https://nodejs.org) 22.12 or later.

```bash
npm install
npm run dev
```

Open the Vite URL shown in the terminal. The development server also accepts connections from other devices on your network.

To run the tests, typecheck, production build and a Wrangler dry-run deployment:

```bash
npm run check
```

## Architecture

| Part | File |
| --- | --- |
| Attractor equations, Lyapunov exponents and dimension | `src/attractor.ts` |
| Point counting and per-pixel signals | `src/field-simulation.ts` |
| Density and signal normalization, and the palettes | `src/density.ts` |
| Background simulation and `OffscreenCanvas` drawing | `src/simulation.worker.ts` |
| 3D orbit view | `src/orbit-renderer.ts` |
| Journey presets, morphing and the delay embedding | `src/motion.ts` |
| Controls, statistics, resizing and export | `src/main.ts` |
| Cloudflare Worker health endpoint and static files | `worker/index.ts` |

## Deployment

Pushes to `main` run [the GitHub Actions workflow](.github/workflows/deploy.yml), which tests, builds, and deploys the application to Cloudflare Workers.

The repository requires two Actions secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

The token should have permission to edit Workers.

## License

[MIT](LICENSE)
