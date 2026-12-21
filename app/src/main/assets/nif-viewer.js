(function () {
    "use strict";

    const MAX_FILE_BYTES = 64 * 1024 * 1024;
    const MAX_BLOCKS = 50000;
    const MAX_VERTICES = 65535;
    const MAX_TRIANGLES = 250000;
    const SKYRIM_LE_VERSION = 0x14020007;

    class NifReader {
        constructor(buffer, start = 0, end = buffer.byteLength) {
            this.view = new DataView(buffer);
            this.offset = start;
            this.end = end;
        }

        require(size) {
            if (!Number.isSafeInteger(size) || size < 0 || this.offset + size > this.end) {
                throw new Error("NIF file is truncated or contains invalid data.");
            }
        }

        u8() {
            this.require(1);
            return this.view.getUint8(this.offset++);
        }

        u16() {
            this.require(2);
            const value = this.view.getUint16(this.offset, true);
            this.offset += 2;
            return value;
        }

        u32() {
            this.require(4);
            const value = this.view.getUint32(this.offset, true);
            this.offset += 4;
            return value;
        }

        i32() {
            this.require(4);
            const value = this.view.getInt32(this.offset, true);
            this.offset += 4;
            return value;
        }

        f32() {
            this.require(4);
            const value = this.view.getFloat32(this.offset, true);
            this.offset += 4;
            return value;
        }

        skip(size) {
            this.require(size);
            this.offset += size;
        }

        nifString() {
            const length = this.u32();
            if (length > 1024 * 1024) {
                throw new Error("NIF contains an invalid string table.");
            }
            this.require(length);
            const bytes = new Uint8Array(this.view.buffer, this.offset, length);
            this.offset += length;
            return new TextDecoder().decode(bytes);
        }
    }

    function parseNif(buffer) {
        if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 32 || buffer.byteLength > MAX_FILE_BYTES) {
            throw new Error("Choose a NIF file smaller than 64 MB.");
        }

        const reader = new NifReader(buffer);
        let headerEnd = 0;
        while (headerEnd < Math.min(buffer.byteLength, 128) && reader.view.getUint8(headerEnd) !== 10) {
            headerEnd++;
        }
        if (headerEnd === Math.min(buffer.byteLength, 128)) {
            throw new Error("NIF header is missing its version line.");
        }

        const header = new TextDecoder().decode(new Uint8Array(buffer, 0, headerEnd)).replace(/\r$/, "");
        reader.offset = headerEnd + 1;
        const version = reader.u32();
        if (!header.startsWith("Gamebryo File Format") || version !== SKYRIM_LE_VERSION) {
            throw new Error("Only Skyrim LE NIF files (20.2.0.7) are supported.");
        }
        if (reader.u8() !== 1) {
            throw new Error("This NIF uses an unsupported byte order.");
        }

        const userVersion = reader.u32();
        const blockCount = reader.u32();
        if (blockCount === 0 || blockCount > MAX_BLOCKS) {
            throw new Error("NIF block count is invalid or too large.");
        }

        let userVersion2 = 0;
        if (version === SKYRIM_LE_VERSION && userVersion >= 3) {
            userVersion2 = reader.u32();
            if (userVersion2 !== 83) {
                throw new Error("Only Skyrim LE NIF files are supported.");
            }
            skipExportString(reader);
            if (userVersion2 > 130) {
                reader.u32();
            }
            if (userVersion2 < 131) {
                skipExportString(reader);
            }
            skipExportString(reader);
            if (userVersion2 >= 103) {
                skipExportString(reader);
            }
        }

        const blockTypeCount = reader.u16();
        if (blockTypeCount === 0 || blockTypeCount > blockCount) {
            throw new Error("NIF block type table is invalid.");
        }

        const blockTypes = [];
        for (let i = 0; i < blockTypeCount; i++) {
            blockTypes.push(reader.nifString());
        }

        const blockTypeIndices = [];
        for (let i = 0; i < blockCount; i++) {
            const typeIndex = reader.u16();
            if (typeIndex >= blockTypes.length) {
                throw new Error("NIF block references an unknown type.");
            }
            blockTypeIndices.push(typeIndex);
        }

        const blockSizes = [];
        let totalBlockBytes = 0;
        for (let i = 0; i < blockCount; i++) {
            const size = reader.u32();
            totalBlockBytes += size;
            if (totalBlockBytes > buffer.byteLength) {
                throw new Error("NIF block sizes exceed the file length.");
            }
            blockSizes.push(size);
        }

        const stringCount = reader.u32();
        reader.u32();
        if (stringCount > MAX_BLOCKS * 4) {
            throw new Error("NIF string table is too large.");
        }
        for (let i = 0; i < stringCount; i++) {
            reader.nifString();
        }

        const groupCount = reader.u32();
        if (groupCount > MAX_BLOCKS) {
            throw new Error("NIF group table is too large.");
        }
        reader.skip(groupCount * 4);

        const blockOffsets = [];
        let blockOffset = reader.offset;
        for (const size of blockSizes) {
            blockOffsets.push(blockOffset);
            blockOffset += size;
            if (blockOffset > buffer.byteLength) {
                throw new Error("NIF block data is truncated.");
            }
        }

        const shapes = [];
        for (let i = 0; i < blockCount; i++) {
            if (blockTypes[blockTypeIndices[i]] !== "NiTriShape") {
                continue;
            }
            const shape = readTriShape(
                buffer,
                blockOffsets[i],
                blockOffsets[i] + blockSizes[i],
                userVersion2
            );
            if (shape.dataIndex >= 0 && shape.dataIndex < blockCount) {
                shapes.push(shape);
            }
        }

        const positions = [];
        const normals = [];
        const indices = [];
        let triangleCount = 0;

        for (const shape of shapes) {
            if (blockTypes[blockTypeIndices[shape.dataIndex]] !== "NiTriShapeData") {
                continue;
            }
            const mesh = readTriShapeData(
                buffer,
                blockOffsets[shape.dataIndex],
                blockOffsets[shape.dataIndex] + blockSizes[shape.dataIndex],
                userVersion2
            );
            if (positions.length / 3 + mesh.positions.length / 3 > MAX_VERTICES) {
                throw new Error("This model exceeds the 65,535-vertex mobile preview limit.");
            }
            if (triangleCount + mesh.indices.length / 3 > MAX_TRIANGLES) {
                throw new Error("This model has too many triangles for the mobile preview.");
            }

            const firstVertex = positions.length / 3;
            for (let i = 0; i < mesh.positions.length; i += 3) {
                const point = transformPoint(
                    mesh.positions[i],
                    mesh.positions[i + 1],
                    mesh.positions[i + 2],
                    shape
                );
                positions.push(point[0], point[1], point[2]);
                if (mesh.normals) {
                    const normal = transformDirection(
                        mesh.normals[i],
                        mesh.normals[i + 1],
                        mesh.normals[i + 2],
                        shape.rotation
                    );
                    normals.push(normal[0], normal[1], normal[2]);
                }
            }
            for (const index of mesh.indices) {
                indices.push(firstVertex + index);
            }
            triangleCount += mesh.indices.length / 3;
        }

        if (positions.length === 0 || indices.length === 0) {
            throw new Error("No supported NiTriShape mesh was found in this NIF.");
        }
        if (normals.length !== positions.length) {
            normals.length = 0;
            calculateNormals(positions, indices, normals);
        }

        normalizeMesh(positions);
        return {
            positions: new Float32Array(positions),
            normals: new Float32Array(normals),
            indices: new Uint16Array(indices),
            vertices: positions.length / 3,
            triangles: triangleCount
        };
    }

    function skipExportString(reader) {
        reader.skip(reader.u8());
    }

    function readTriShape(buffer, start, end, userVersion2) {
        const reader = new NifReader(buffer, start, end);
        reader.u32();
        const extraDataCount = reader.u32();
        if (extraDataCount > MAX_BLOCKS) {
            throw new Error("NIF shape has too many extra data blocks.");
        }

        reader.skip(extraDataCount * 4);
        reader.i32();
        if (userVersion2 > 26) {
            reader.u32();
        } else {
            reader.u16();
        }

        const translation = [reader.f32(), reader.f32(), reader.f32()];
        const rotation = [];
        for (let i = 0; i < 9; i++) {
            rotation.push(reader.f32());
        }
        const scale = reader.f32();
        if (userVersion2 <= 34) {
            const propertyCount = reader.u32();
            if (propertyCount > MAX_BLOCKS) {
                throw new Error("NIF shape has too many properties.");
            }
            reader.skip(propertyCount * 4);
        }
        reader.i32();
        const dataIndex = reader.i32();

        return { dataIndex, translation, rotation, scale };
    }

    function readTriShapeData(buffer, start, end, userVersion2) {
        const reader = new NifReader(buffer, start, end);
        reader.i32();
        const vertexCount = reader.u16();
        if (vertexCount === 0 || vertexCount > MAX_VERTICES) {
            throw new Error("NIF mesh vertex count is invalid.");
        }
        reader.u8();
        reader.u8();
        const hasVertices = reader.u8() !== 0;
        if (!hasVertices) {
            throw new Error("NIF mesh does not contain vertex positions.");
        }
        const positions = new Float32Array(vertexCount * 3);
        for (let i = 0; i < positions.length; i++) {
            positions[i] = reader.f32();
            if (!Number.isFinite(positions[i])) {
                throw new Error("NIF mesh contains invalid vertex positions.");
            }
        }

        const dataFlags = reader.u16();
        if (userVersion2 > 34) {
            reader.u32();
        }

        let normals = null;
        const hasNormals = reader.u8() !== 0;
        if (hasNormals) {
            normals = new Float32Array(vertexCount * 3);
            for (let i = 0; i < normals.length; i++) {
                normals[i] = reader.f32();
            }
        }
        if (hasNormals && (dataFlags & 0x1000) !== 0) {
            reader.skip(vertexCount * 3 * 4 * 2);
        }

        reader.skip(4 * 4);
        const hasVertexColors = reader.u8() !== 0;
        if (hasVertexColors) {
            reader.skip(vertexCount * 4 * 4);
        }

        const uvSetCount = dataFlags & 1;
        reader.skip(uvSetCount * vertexCount * 2 * 4);
        reader.u16();
        reader.i32();

        const declaredTriangleCount = reader.u16();
        const trianglePointCount = reader.u32();
        const hasTriangles = reader.u8() !== 0;
        if (!hasTriangles || trianglePointCount !== declaredTriangleCount * 3) {
            throw new Error("NIF mesh has an unsupported triangle index table.");
        }
        if (declaredTriangleCount === 0 || declaredTriangleCount > MAX_TRIANGLES) {
            throw new Error("NIF mesh triangle count is invalid.");
        }

        const indices = new Uint16Array(trianglePointCount);
        for (let i = 0; i < indices.length; i++) {
            const index = reader.u16();
            if (index >= vertexCount) {
                throw new Error("NIF mesh contains an out-of-range triangle index.");
            }
            indices[i] = index;
        }

        const matchGroupCount = reader.u16();
        if (matchGroupCount > vertexCount) {
            throw new Error("NIF mesh match group count is invalid.");
        }
        for (let i = 0; i < matchGroupCount; i++) {
            const groupSize = reader.u16();
            reader.skip(groupSize * 2);
        }

        return { positions, normals, indices };
    }

    function transformPoint(x, y, z, shape) {
        const matrix = shape.rotation;
        return [
            shape.translation[0] + shape.scale * (matrix[0] * x + matrix[1] * y + matrix[2] * z),
            shape.translation[1] + shape.scale * (matrix[3] * x + matrix[4] * y + matrix[5] * z),
            shape.translation[2] + shape.scale * (matrix[6] * x + matrix[7] * y + matrix[8] * z)
        ];
    }

    function transformDirection(x, y, z, matrix) {
        const nx = matrix[0] * x + matrix[1] * y + matrix[2] * z;
        const ny = matrix[3] * x + matrix[4] * y + matrix[5] * z;
        const nz = matrix[6] * x + matrix[7] * y + matrix[8] * z;
        const length = Math.hypot(nx, ny, nz) || 1;
        return [nx / length, ny / length, nz / length];
    }

    function calculateNormals(positions, indices, normals) {
        for (let i = 0; i < positions.length; i++) {
            normals[i] = 0;
        }
        for (let i = 0; i < indices.length; i += 3) {
            const a = indices[i] * 3;
            const b = indices[i + 1] * 3;
            const c = indices[i + 2] * 3;
            const abx = positions[b] - positions[a];
            const aby = positions[b + 1] - positions[a + 1];
            const abz = positions[b + 2] - positions[a + 2];
            const acx = positions[c] - positions[a];
            const acy = positions[c + 1] - positions[a + 1];
            const acz = positions[c + 2] - positions[a + 2];
            const nx = aby * acz - abz * acy;
            const ny = abz * acx - abx * acz;
            const nz = abx * acy - aby * acx;
            for (const vertex of [a, b, c]) {
                normals[vertex] += nx;
                normals[vertex + 1] += ny;
                normals[vertex + 2] += nz;
            }
        }
        for (let i = 0; i < normals.length; i += 3) {
            const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
            normals[i] /= length;
            normals[i + 1] /= length;
            normals[i + 2] /= length;
        }
    }

    function normalizeMesh(positions) {
        const min = [Infinity, Infinity, Infinity];
        const max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < positions.length; i += 3) {
            for (let axis = 0; axis < 3; axis++) {
                min[axis] = Math.min(min[axis], positions[i + axis]);
                max[axis] = Math.max(max[axis], positions[i + axis]);
            }
        }
        const center = min.map((value, axis) => (value + max[axis]) * 0.5);
        const largestDimension = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
        const scale = largestDimension > 0 ? 2 / largestDimension : 1;
        for (let i = 0; i < positions.length; i += 3) {
            positions[i] = (positions[i] - center[0]) * scale;
            positions[i + 1] = (positions[i + 1] - center[1]) * scale;
            positions[i + 2] = (positions[i + 2] - center[2]) * scale;
        }
    }

    class WebGLModelViewer {
        constructor(canvas) {
            this.canvas = canvas;
            this.model = null;
            this.rotationX = -0.3;
            this.rotationY = 0.6;
            this.zoom = 1;
            this.gl = canvas.getContext("webgl", {
                alpha: false,
                antialias: false,
                depth: true,
                powerPreference: "low-power",
                preserveDrawingBuffer: false,
                stencil: false
            });
            if (!this.gl) {
                throw new Error("WebGL is unavailable. Check that Android hardware acceleration is enabled.");
            }
            this.initializeProgram();
            this.initializeInput();
            this.resize();
            window.addEventListener("resize", () => this.resize());
            if (typeof ResizeObserver !== "undefined") {
                new ResizeObserver(() => this.resize()).observe(canvas);
            }
        }

        initializeProgram() {
            const gl = this.gl;
            const vertexShader = this.compileShader(gl.VERTEX_SHADER, `
                attribute vec3 aPosition;
                attribute vec3 aNormal;
                uniform mat4 uMvp;
                uniform mat4 uModel;
                varying lowp float vLight;
                void main() {
                    vec3 normal = normalize((uModel * vec4(aNormal, 0.0)).xyz);
                    vec3 light = normalize(vec3(0.35, 0.8, 0.55));
                    vLight = 0.32 + 0.68 * max(dot(normal, light), 0.0);
                    gl_Position = uMvp * vec4(aPosition, 1.0);
                }
            `);
            const fragmentShader = this.compileShader(gl.FRAGMENT_SHADER, `
                precision mediump float;
                varying lowp float vLight;
                void main() {
                    gl_FragColor = vec4(vec3(0.56, 0.72, 0.9) * vLight, 1.0);
                }
            `);

            this.program = gl.createProgram();
            gl.attachShader(this.program, vertexShader);
            gl.attachShader(this.program, fragmentShader);
            gl.linkProgram(this.program);
            if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
                throw new Error("The Mali-compatible WebGL shader could not be linked.");
            }
            gl.deleteShader(vertexShader);
            gl.deleteShader(fragmentShader);
            this.attributes = {
                position: gl.getAttribLocation(this.program, "aPosition"),
                normal: gl.getAttribLocation(this.program, "aNormal")
            };
            this.uniforms = {
                mvp: gl.getUniformLocation(this.program, "uMvp"),
                model: gl.getUniformLocation(this.program, "uModel")
            };
        }

        compileShader(type, source) {
            const gl = this.gl;
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                const message = gl.getShaderInfoLog(shader);
                gl.deleteShader(shader);
                throw new Error(`WebGL shader compilation failed: ${message}`);
            }
            return shader;
        }

        setModel(model) {
            const gl = this.gl;
            if (this.positionBuffer) {
                gl.deleteBuffer(this.positionBuffer);
                gl.deleteBuffer(this.normalBuffer);
                gl.deleteBuffer(this.indexBuffer);
                this.positionBuffer = null;
                this.normalBuffer = null;
                this.indexBuffer = null;
            }
            this.model = model;
            if (!model) {
                this.draw();
                return;
            }
            this.positionBuffer = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
            gl.bufferData(gl.ARRAY_BUFFER, model.positions, gl.STATIC_DRAW);
            this.normalBuffer = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, this.normalBuffer);
            gl.bufferData(gl.ARRAY_BUFFER, model.normals, gl.STATIC_DRAW);
            this.indexBuffer = gl.createBuffer();
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, model.indices, gl.STATIC_DRAW);
            this.rotationX = -0.3;
            this.rotationY = 0.6;
            this.zoom = 1;
            this.draw();
        }

        initializeInput() {
            const pointers = new Map();
            let lastX = 0;
            let lastY = 0;
            let pinchDistance = 0;
            this.canvas.addEventListener("pointerdown", event => {
                pointers.set(event.pointerId, [event.clientX, event.clientY]);
                if (pointers.size === 1) {
                    lastX = event.clientX;
                    lastY = event.clientY;
                } else if (pointers.size === 2) {
                    pinchDistance = pointerDistance(pointers);
                }
                this.canvas.setPointerCapture(event.pointerId);
            });
            this.canvas.addEventListener("pointermove", event => {
                if (!pointers.has(event.pointerId)) return;
                pointers.set(event.pointerId, [event.clientX, event.clientY]);
                if (pointers.size >= 2) {
                    const distance = pointerDistance(pointers);
                    if (pinchDistance > 0) {
                        this.zoom = Math.max(0.5, Math.min(2.5, this.zoom * distance / pinchDistance));
                    }
                    pinchDistance = distance;
                } else {
                    this.rotationY += (event.clientX - lastX) * 0.01;
                    this.rotationX += (event.clientY - lastY) * 0.01;
                    lastX = event.clientX;
                    lastY = event.clientY;
                }
                this.draw();
            });
            const endPointer = event => {
                pointers.delete(event.pointerId);
                pinchDistance = pointers.size === 2 ? pointerDistance(pointers) : 0;
                if (pointers.size === 1) {
                    [lastX, lastY] = pointers.values().next().value;
                }
            };
            this.canvas.addEventListener("pointerup", endPointer);
            this.canvas.addEventListener("pointercancel", endPointer);
            this.canvas.addEventListener("wheel", event => {
                event.preventDefault();
                this.zoom = Math.max(0.5, Math.min(2.5, this.zoom * (event.deltaY < 0 ? 1.08 : 0.92)));
                this.draw();
            }, { passive: false });
        }

        resize() {
            const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
            const width = Math.max(1, Math.min(1600, Math.round(this.canvas.clientWidth * ratio)));
            const height = Math.max(1, Math.min(1600, Math.round(this.canvas.clientHeight * ratio)));
            if (this.canvas.width !== width || this.canvas.height !== height) {
                this.canvas.width = width;
                this.canvas.height = height;
                this.draw();
            }
        }

        draw() {
            const gl = this.gl;
            gl.viewport(0, 0, this.canvas.width, this.canvas.height);
            gl.clearColor(0.067, 0.082, 0.11, 1);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            if (!this.model) return;
            gl.enable(gl.DEPTH_TEST);
            gl.useProgram(this.program);

            gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
            gl.enableVertexAttribArray(this.attributes.position);
            gl.vertexAttribPointer(this.attributes.position, 3, gl.FLOAT, false, 0, 0);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.normalBuffer);
            gl.enableVertexAttribArray(this.attributes.normal);
            gl.vertexAttribPointer(this.attributes.normal, 3, gl.FLOAT, false, 0, 0);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);

            const modelMatrix = multiply(rotationX(this.rotationX), rotationY(this.rotationY));
            const viewMatrix = translation(0, 0, -3.2 / this.zoom);
            const projectionMatrix = perspective(
                Math.PI / 3,
                this.canvas.width / this.canvas.height,
                0.1,
                50
            );
            gl.uniformMatrix4fv(this.uniforms.model, false, modelMatrix);
            gl.uniformMatrix4fv(this.uniforms.mvp, false, multiply(projectionMatrix, multiply(viewMatrix, modelMatrix)));
            gl.drawElements(gl.TRIANGLES, this.model.indices.length, gl.UNSIGNED_SHORT, 0);
        }
    }

    function pointerDistance(pointers) {
        const [first, second] = [...pointers.values()];
        return Math.hypot(first[0] - second[0], first[1] - second[1]);
    }

    function identity() {
        return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    }

    function multiply(a, b) {
        const result = new Float32Array(16);
        for (let column = 0; column < 4; column++) {
            for (let row = 0; row < 4; row++) {
                for (let k = 0; k < 4; k++) {
                    result[column * 4 + row] += a[k * 4 + row] * b[column * 4 + k];
                }
            }
        }
        return result;
    }

    function rotationX(angle) {
        const matrix = identity();
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        matrix[5] = c;
        matrix[6] = s;
        matrix[9] = -s;
        matrix[10] = c;
        return matrix;
    }

    function rotationY(angle) {
        const matrix = identity();
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        matrix[0] = c;
        matrix[2] = -s;
        matrix[8] = s;
        matrix[10] = c;
        return matrix;
    }

    function translation(x, y, z) {
        const matrix = identity();
        matrix[12] = x;
        matrix[13] = y;
        matrix[14] = z;
        return matrix;
    }

    function perspective(fov, aspect, near, far) {
        const f = 1 / Math.tan(fov / 2);
        const range = 1 / (near - far);
        return new Float32Array([
            f / aspect, 0, 0, 0,
            0, f, 0, 0,
            0, 0, (far + near) * range, -1,
            0, 0, 2 * far * near * range, 0
        ]);
    }

    function startApp() {
        const canvas = document.getElementById("renderCanvas");
        const message = document.getElementById("viewerMessage");
        const status = document.getElementById("status");
        const info = document.getElementById("info");
        const fileInput = document.getElementById("fileInput");
        let viewer;

        try {
            viewer = new WebGLModelViewer(canvas);
        } catch (error) {
            status.textContent = error.message;
            return;
        }

        document.getElementById("openButton").addEventListener("click", () => fileInput.click());
        document.getElementById("resetButton").addEventListener("click", () => {
            viewer.setModel(null);
            fileInput.value = "";
            message.hidden = false;
            status.textContent = "Select a Skyrim LE NIF file to begin";
            info.textContent = "No file loaded";
        });

        fileInput.addEventListener("change", async event => {
            const file = event.target.files && event.target.files[0];
            if (!file) return;
            status.textContent = "Reading and preparing the mesh...";
            info.textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} KB`;
            try {
                const model = parseNif(await readFile(file));
                viewer.setModel(model);
                message.hidden = true;
                status.textContent = `${model.triangles.toLocaleString()} triangles · drag to rotate, pinch to zoom`;
                info.textContent = [
                    `Filename: ${file.name}`,
                    `Size: ${(file.size / 1024).toFixed(2)} KB`,
                    "Format: Skyrim LE NiTriShape",
                    `Vertices: ${model.vertices.toLocaleString()}`,
                    `Triangles: ${model.triangles.toLocaleString()}`
                ].join("\n");
            } catch (error) {
                status.textContent = error.message;
            }
        });
    }

    function readFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error("Unable to read the selected NIF file."));
            reader.readAsArrayBuffer(file);
        });
    }

    if (typeof module !== "undefined" && module.exports) {
        module.exports = { parseNif };
    } else {
        startApp();
    }
})();
