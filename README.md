# Skyrim NIF Studio

Android WebView app for previewing static Skyrim LE (`20.2.0.7`) NIF meshes.
Open a `.nif` file, drag to rotate, and pinch to zoom. The preview currently
supports `NiTriShape` / `NiTriShapeData`; textures, animation, and SSE
`BSTriShape` files are not supported.

The viewer uses WebGL 1.0, disables antialiasing, caps render resolution, and
requests a low-power GPU context for mobile devices such as Mali.