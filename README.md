# Skyrim NIF Studio

Android WebView app for previewing static Skyrim LE (`20.2.0.7`) NIF meshes.
Open a `.nif` file, drag to rotate, and pinch to zoom. The preview supports
`NiTriShape` / `NiTriShapeData` and manual DDS diffuse textures in DXT1, DXT3,
or DXT5 format. The viewer reads each shape's material and UV transform, then
lets you select a separate `.dds` for every material after opening the NIF.
Textures are decoded on the CPU and uploaded to WebGL as RGBA; animation and SSE
`BSTriShape` files are not supported.
DDS rows are oriented to match the NIF texture-coordinate convention.

The viewer uses WebGL 1.0, disables antialiasing, caps render resolution, and
requests a low-power GPU context for mobile devices such as Mali.
NIF coordinates are converted from Z-up to the viewer's Y-up convention, with
the camera initially facing the model's front.