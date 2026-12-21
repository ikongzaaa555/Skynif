(function () {
    "use strict";

    const MAX_FILE_BYTES = 64 * 1024 * 1024;
    const MAX_BLOCKS = 50000;
    const MAX_VERTICES = 65535;
    const MAX_TRIANGLES = 250000;
    const MAX_TEXTURE_PIXELS = 8 * 1024 * 1024;
    const MAX_TEXTURE_DIMENSION = 4096;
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
        const stringTable = [];
        for (let i = 0; i < stringCount; i++) {
            stringTable.push(reader.nifString());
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
                userVersion2,
                stringTable
            );
            if (shape.dataIndex >= 0 && shape.dataIndex < blockCount) {
                shapes.push(shape);
            }
        }

        const positions = [];
        const normals = [];
        const meshes = [];
        const materials = [];
        const materialIndices = new Map();
        let triangleCount = 0;

        for (const shape of shapes) {
            if (blockTypes[blockTypeIndices[shape.dataIndex]] !== "NiTriShapeData") {
                continue;
            }
            const shaderType = blockTypes[blockTypeIndices[shape.shaderIndex]];
            if (shape.shaderIndex < 0 || shaderType !== "BSLightingShaderProperty") {
                continue;
            }
            let materialIndex = materialIndices.get(shape.shaderIndex);
            if (materialIndex === undefined) {
                const shader = readLightingShaderProperty(
                    buffer,
                    blockOffsets[shape.shaderIndex],
                    blockOffsets[shape.shaderIndex] + blockSizes[shape.shaderIndex]
                );
                const texturePaths = shader.textureSetIndex >= 0 &&
                    shader.textureSetIndex < blockCount &&
                    blockTypes[blockTypeIndices[shader.textureSetIndex]] === "BSShaderTextureSet"
                    ? readTextureSet(
                        buffer,
                        blockOffsets[shader.textureSetIndex],
                        blockOffsets[shader.textureSetIndex] + blockSizes[shader.textureSetIndex]
                    )
                    : [];
                materialIndex = materials.length;
                materialIndices.set(shape.shaderIndex, materialIndex);
                materials.push({
                    name: texturePaths[0] ? texturePaths[0].split(/[\\/]/).pop() : `Material ${materialIndex + 1}`,
                    texturePath: texturePaths[0] || "",
                    uvOffset: shader.uvOffset,
                    uvScale: shader.uvScale,
                    texture: null
                });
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

            if (!mesh.normals) {
                mesh.normals = new Float32Array(mesh.positions.length);
                calculateNormals(mesh.positions, mesh.indices, mesh.normals);
            }

            const startVertex = positions.length / 3;
            for (let i = 0; i < mesh.positions.length; i += 3) {
                const point = transformPoint(
                    mesh.positions[i],
                    mesh.positions[i + 1],
                    mesh.positions[i + 2],
                    shape
                );
                positions.push(point[0], point[1], point[2]);
                const normal = transformDirection(
                    mesh.normals[i],
                    mesh.normals[i + 1],
                    mesh.normals[i + 2],
                    shape.rotation
                );
                normals.push(normal[0], normal[1], normal[2]);
            }
            const transformedUvs = mesh.uvs
                ? applyUvTransform(mesh.uvs, materials[materialIndex].uvOffset, materials[materialIndex].uvScale)
                : new Float32Array(mesh.positions.length / 3 * 2);
            meshes.push({
                startVertex,
                vertexCount: mesh.positions.length / 3,
                normals: new Float32Array(normals.slice(startVertex * 3)),
                uvs: transformedUvs,
                indices: mesh.indices,
                materialIndex
            });
            for (let i = 0; i < transformedUvs.length; i += 2) {
                if (!Number.isFinite(transformedUvs[i]) || !Number.isFinite(transformedUvs[i + 1])) {
                    throw new Error("NIF mesh contains invalid texture coordinates.");
                }
            }
            triangleCount += mesh.indices.length / 3;
        }

        if (positions.length === 0 || meshes.length === 0) {
            throw new Error("No supported NiTriShape mesh was found in this NIF.");
        }

        normalizeMesh(positions);
        for (const mesh of meshes) {
            const first = mesh.startVertex * 3;
            mesh.positions = new Float32Array(positions.slice(first, first + mesh.vertexCount * 3));
            delete mesh.startVertex;
        }

        return {
            meshes,
            materials,
            vertices: positions.length / 3,
            triangles: triangleCount
        };
    }

    function skipExportString(reader) {
        reader.skip(reader.u8());
    }

    function readTriShape(buffer, start, end, userVersion2, stringTable) {
        const reader = new NifReader(buffer, start, end);
        const nameIndex = reader.u32();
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
        reader.i32();
        const materialCount = reader.u32();
        if (materialCount > MAX_BLOCKS) {
            throw new Error("NIF shape has too many materials.");
        }
        reader.skip(materialCount * 4);
        reader.skip(materialCount * 4);
        reader.i32();
        reader.u8();
        const shaderIndex = reader.i32();

        return {
            name: stringTable[nameIndex] || `Shape`,
            dataIndex,
            shaderIndex,
            translation,
            rotation,
            scale
        };
    }

    function readLightingShaderProperty(buffer, start, end) {
        const reader = new NifReader(buffer, start, end);
        reader.u32();
        reader.u32();
        const extraDataCount = reader.u32();
        if (extraDataCount > MAX_BLOCKS) {
            throw new Error("NIF shader has too many extra data blocks.");
        }
        reader.skip(extraDataCount * 4);
        reader.i32();
        reader.u32();
        reader.u32();
        const uvOffset = [reader.f32(), reader.f32()];
        const uvScale = [reader.f32(), reader.f32()];
        const textureSetIndex = reader.i32();
        return { uvOffset, uvScale, textureSetIndex };
    }

    function readTextureSet(buffer, start, end) {
        const reader = new NifReader(buffer, start, end);
        const textureCount = reader.u32();
        if (textureCount > 64) {
            throw new Error("NIF shader texture set is invalid.");
        }
        const paths = [];
        for (let i = 0; i < textureCount; i++) {
            paths.push(reader.nifString());
        }
        return paths;
    }

    function applyUvTransform(uvs, offset, scale) {
        const transformed = new Float32Array(uvs.length);
        for (let i = 0; i < uvs.length; i += 2) {
            transformed[i] = uvs[i] * scale[0] + offset[0];
            transformed[i + 1] = uvs[i + 1] * scale[1] + offset[1];
        }
        return transformed;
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
        let uvs = null;
        for (let set = 0; set < uvSetCount; set++) {
            if (set === 0) {
                uvs = new Float32Array(vertexCount * 2);
                for (let i = 0; i < uvs.length; i++) {
                    uvs[i] = reader.f32();
                }
            } else {
                reader.skip(vertexCount * 2 * 4);
            }
        }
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

        return { positions, normals, uvs, indices };
    }

    function parseDds(buffer) {
        if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 128 || buffer.byteLength > MAX_FILE_BYTES) {
            throw new Error("Choose a valid DDS file smaller than 64 MB.");
        }

        const view = new DataView(buffer);
        if (view.getUint32(0, true) !== 0x20534444 || view.getUint32(4, true) !== 124) {
            throw new Error("This file does not have a valid DDS header.");
        }

        const height = view.getUint32(12, true);
        const width = view.getUint32(16, true);
        if (
            width === 0 ||
            height === 0 ||
            width > MAX_TEXTURE_DIMENSION ||
            height > MAX_TEXTURE_DIMENSION ||
            width * height > MAX_TEXTURE_PIXELS
        ) {
            throw new Error("DDS texture is too large for the mobile preview (maximum 4096 px and 8 megapixels).");
        }

        if (view.getUint32(76, true) !== 32 || (view.getUint32(80, true) & 0x4) === 0) {
            throw new Error("Only block-compressed DDS textures (DXT1, DXT3, or DXT5) are supported.");
        }

        const fourCC = String.fromCharCode(
            view.getUint8(84),
            view.getUint8(85),
            view.getUint8(86),
            view.getUint8(87)
        );
        const blockBytes = fourCC === "DXT1" ? 8 : 16;
        if (fourCC !== "DXT1" && fourCC !== "DXT3" && fourCC !== "DXT5") {
            throw new Error(`Unsupported DDS format ${fourCC}. Use DXT1, DXT3, or DXT5.`);
        }

        const blocksWide = Math.ceil(width / 4);
        const blocksHigh = Math.ceil(height / 4);
        const requiredBytes = blocksWide * blocksHigh * blockBytes;
        if (128 + requiredBytes > buffer.byteLength) {
            throw new Error("DDS texture data is truncated.");
        }

        const pixels = new Uint8Array(width * height * 4);
        let offset = 128;
        for (let blockY = 0; blockY < blocksHigh; blockY++) {
            for (let blockX = 0; blockX < blocksWide; blockX++) {
                decodeDdsBlock(view, offset, fourCC, width, height, blockX, blockY, pixels);
                offset += blockBytes;
            }
        }

        return { width, height, format: fourCC, pixels };
    }

    function decodeDdsBlock(view, offset, format, width, height, blockX, blockY, pixels) {
        const colorOffset = offset + (format === "DXT1" ? 0 : 8);
        const color0 = view.getUint16(colorOffset, true);
        const color1 = view.getUint16(colorOffset + 2, true);
        const red0 = Math.round(((color0 >>> 11) & 0x1f) * 255 / 31);
        const green0 = Math.round(((color0 >>> 5) & 0x3f) * 255 / 63);
        const blue0 = Math.round((color0 & 0x1f) * 255 / 31);
        const red1 = Math.round(((color1 >>> 11) & 0x1f) * 255 / 31);
        const green1 = Math.round(((color1 >>> 5) & 0x3f) * 255 / 63);
        const blue1 = Math.round((color1 & 0x1f) * 255 / 31);
        const fourColorMode = format !== "DXT1" || color0 > color1;
        const blendFirstWeight = fourColorMode ? 2 : 1;
        const blendSecondWeight = fourColorMode ? 1 : 1;
        const blendDivisor = fourColorMode ? 3 : 2;
        const red2 = Math.round((red0 * blendFirstWeight + red1 * blendSecondWeight) / blendDivisor);
        const green2 = Math.round((green0 * blendFirstWeight + green1 * blendSecondWeight) / blendDivisor);
        const blue2 = Math.round((blue0 * blendFirstWeight + blue1 * blendSecondWeight) / blendDivisor);
        const red3 = fourColorMode ? Math.round((red0 + 2 * red1) / 3) : 0;
        const green3 = fourColorMode ? Math.round((green0 + 2 * green1) / 3) : 0;
        const blue3 = fourColorMode ? Math.round((blue0 + 2 * blue1) / 3) : 0;

        const colorIndices = view.getUint32(colorOffset + 4, true);
        const alpha0 = format === "DXT5" ? view.getUint8(offset) : 0;
        const alpha1 = format === "DXT5" ? view.getUint8(offset + 1) : 0;
        const alphaSelectorsLow = format === "DXT5" ? view.getUint32(offset + 2, true) : 0;
        const alphaSelectorsHigh = format === "DXT5" ? view.getUint16(offset + 6, true) : 0;
        let alpha2 = 0;
        let alpha3 = 0;
        let alpha4 = 0;
        let alpha5 = 0;
        let alpha6 = 0;
        let alpha7 = 0;
        if (format === "DXT5" && alpha0 > alpha1) {
            alpha2 = Math.floor((6 * alpha0 + alpha1) / 7);
            alpha3 = Math.floor((5 * alpha0 + 2 * alpha1) / 7);
            alpha4 = Math.floor((4 * alpha0 + 3 * alpha1) / 7);
            alpha5 = Math.floor((3 * alpha0 + 4 * alpha1) / 7);
            alpha6 = Math.floor((2 * alpha0 + 5 * alpha1) / 7);
            alpha7 = Math.floor((alpha0 + 6 * alpha1) / 7);
        } else if (format === "DXT5") {
            alpha2 = Math.floor((4 * alpha0 + alpha1) / 5);
            alpha3 = Math.floor((3 * alpha0 + 2 * alpha1) / 5);
            alpha4 = Math.floor((2 * alpha0 + 3 * alpha1) / 5);
            alpha5 = Math.floor((alpha0 + 4 * alpha1) / 5);
            alpha6 = 0;
            alpha7 = 255;
        }

        for (let pixel = 0; pixel < 16; pixel++) {
            const x = blockX * 4 + (pixel & 3);
            const y = blockY * 4 + (pixel >> 2);
            if (x >= width || y >= height) continue;

            const colorIndex = (colorIndices >>> (pixel * 2)) & 3;
            let red;
            let green;
            let blue;
            if (colorIndex === 0) {
                red = red0;
                green = green0;
                blue = blue0;
            } else if (colorIndex === 1) {
                red = red1;
                green = green1;
                blue = blue1;
            } else if (colorIndex === 2) {
                red = red2;
                green = green2;
                blue = blue2;
            } else {
                red = red3;
                green = green3;
                blue = blue3;
            }
            let alpha = 255;
            if (format === "DXT1" && !fourColorMode && colorIndex === 3) {
                alpha = 0;
            } else if (format === "DXT3") {
                const alphaWord = view.getUint32(offset + (pixel < 8 ? 0 : 4), true);
                const shift = (pixel & 7) * 4;
                alpha = ((alphaWord >>> shift) & 0xf) * 17;
            } else if (format === "DXT5") {
                const alphaIndex = readDxt5AlphaIndex(alphaSelectorsLow, alphaSelectorsHigh, pixel);
                if (alphaIndex === 0) alpha = alpha0;
                else if (alphaIndex === 1) alpha = alpha1;
                else if (alphaIndex === 2) alpha = alpha2;
                else if (alphaIndex === 3) alpha = alpha3;
                else if (alphaIndex === 4) alpha = alpha4;
                else if (alphaIndex === 5) alpha = alpha5;
                else if (alphaIndex === 6) alpha = alpha6;
                else alpha = alpha7;
            }

            const flippedY = height - 1 - y;
            const destination = (flippedY * width + x) * 4;
            pixels[destination] = red;
            pixels[destination + 1] = green;
            pixels[destination + 2] = blue;
            pixels[destination + 3] = alpha;
        }
    }

    function readDxt5AlphaIndex(low, high, pixel) {
        const bitOffset = pixel * 3;
        if (bitOffset < 30) {
            return (low >>> bitOffset) & 7;
        }
        if (bitOffset < 32) {
            return ((low >>> bitOffset) | (high << (32 - bitOffset))) & 7;
        }
        return (high >>> (bitOffset - 32)) & 7;
    }

    function transformPoint(x, y, z, shape) {
        const matrix = shape.rotation;
        const transformedX = shape.translation[0] +
            shape.scale * (matrix[0] * x + matrix[1] * y + matrix[2] * z);
        const transformedY = shape.translation[1] +
            shape.scale * (matrix[3] * x + matrix[4] * y + matrix[5] * z);
        const transformedZ = shape.translation[2] +
            shape.scale * (matrix[6] * x + matrix[7] * y + matrix[8] * z);
        return [transformedX, transformedZ, -transformedY];
    }

    function transformDirection(x, y, z, matrix) {
        const nx = matrix[0] * x + matrix[1] * y + matrix[2] * z;
        const ny = matrix[3] * x + matrix[4] * y + matrix[5] * z;
        const nz = matrix[6] * x + matrix[7] * y + matrix[8] * z;
        const length = Math.hypot(nx, ny, nz) || 1;
        return [nx / length, nz / length, -ny / length];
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
            this.rotationY = Math.PI;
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
                attribute vec2 aUv;
                uniform mat4 uMvp;
                uniform mat4 uModel;
                varying lowp float vLight;
                varying mediump vec2 vUv;
                void main() {
                    vec3 normal = normalize((uModel * vec4(aNormal, 0.0)).xyz);
                    vec3 light = normalize(vec3(0.35, 0.8, 0.55));
                    vLight = 0.32 + 0.68 * max(dot(normal, light), 0.0);
                    vUv = aUv;
                    gl_Position = uMvp * vec4(aPosition, 1.0);
                }
            `);
            const fragmentShader = this.compileShader(gl.FRAGMENT_SHADER, `
                precision mediump float;
                varying lowp float vLight;
                varying mediump vec2 vUv;
                uniform sampler2D uTexture;
                uniform float uHasTexture;
                void main() {
                    vec4 baseColor = mix(
                        vec4(0.56, 0.72, 0.9, 1.0),
                        texture2D(uTexture, vUv),
                        uHasTexture
                    );
                    gl_FragColor = vec4(baseColor.rgb * vLight, baseColor.a);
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
                normal: gl.getAttribLocation(this.program, "aNormal"),
                uv: gl.getAttribLocation(this.program, "aUv")
            };
            this.uniforms = {
                mvp: gl.getUniformLocation(this.program, "uMvp"),
                model: gl.getUniformLocation(this.program, "uModel"),
                texture: gl.getUniformLocation(this.program, "uTexture"),
                hasTexture: gl.getUniformLocation(this.program, "uHasTexture")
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
            if (this.meshBuffers) {
                for (const mesh of this.meshBuffers) {
                    gl.deleteBuffer(mesh.positionBuffer);
                    gl.deleteBuffer(mesh.normalBuffer);
                    gl.deleteBuffer(mesh.uvBuffer);
                    gl.deleteBuffer(mesh.indexBuffer);
                }
            }
            if (this.model) {
                for (const material of this.model.materials) {
                    if (material.texture) gl.deleteTexture(material.texture);
                    material.texture = null;
                }
            }
            this.model = model;
            this.meshBuffers = [];
            if (!model) {
                this.draw();
                return;
            }
            for (const mesh of model.meshes) {
                const positionBuffer = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
                gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
                const normalBuffer = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, normalBuffer);
                gl.bufferData(gl.ARRAY_BUFFER, mesh.normals, gl.STATIC_DRAW);
                const uvBuffer = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
                gl.bufferData(gl.ARRAY_BUFFER, mesh.uvs, gl.STATIC_DRAW);
                const indexBuffer = gl.createBuffer();
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
                gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
                this.meshBuffers.push({
                    positionBuffer,
                    normalBuffer,
                    uvBuffer,
                    indexBuffer,
                    indexCount: mesh.indices.length,
                    material: model.materials[mesh.materialIndex]
                });
            }
            this.rotationX = -0.3;
            this.rotationY = Math.PI;
            this.zoom = 1;
            this.draw();
        }

        setMaterialTexture(materialIndex, texture) {
            const gl = this.gl;
            if (!this.model || !this.model.materials[materialIndex]) {
                throw new Error("The selected NIF material is no longer available.");
            }
            const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
            if (texture.width > maxSize || texture.height > maxSize) {
                throw new Error(`This GPU supports textures up to ${maxSize} px.`);
            }

            const handle = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, handle);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texImage2D(
                gl.TEXTURE_2D,
                0,
                gl.RGBA,
                texture.width,
                texture.height,
                0,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                texture.pixels
            );
            if (isPowerOfTwo(texture.width) && isPowerOfTwo(texture.height)) {
                gl.generateMipmap(gl.TEXTURE_2D);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
            }

            const error = gl.getError();
            if (error !== gl.NO_ERROR) {
                gl.deleteTexture(handle);
                throw new Error(`GPU could not upload this DDS texture (WebGL error ${error}).`);
            }
            const material = this.model.materials[materialIndex];
            if (material.texture) gl.deleteTexture(material.texture);
            material.texture = handle;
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

            for (const mesh of this.meshBuffers) {
                gl.bindBuffer(gl.ARRAY_BUFFER, mesh.positionBuffer);
                gl.enableVertexAttribArray(this.attributes.position);
                gl.vertexAttribPointer(this.attributes.position, 3, gl.FLOAT, false, 0, 0);
                gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normalBuffer);
                gl.enableVertexAttribArray(this.attributes.normal);
                gl.vertexAttribPointer(this.attributes.normal, 3, gl.FLOAT, false, 0, 0);
                gl.bindBuffer(gl.ARRAY_BUFFER, mesh.uvBuffer);
                gl.enableVertexAttribArray(this.attributes.uv);
                gl.vertexAttribPointer(this.attributes.uv, 2, gl.FLOAT, false, 0, 0);
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, mesh.material.texture || null);
                gl.uniform1i(this.uniforms.texture, 0);
                gl.uniform1f(this.uniforms.hasTexture, mesh.material.texture ? 1 : 0);
                gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0);
            }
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
        const materialControls = document.getElementById("materialControls");
        let viewer;
        let modelInfo = "No file loaded";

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
            modelInfo = "No file loaded";
            materialControls.textContent = "Open a NIF to load its materials.";
            message.hidden = false;
            status.textContent = "Select a Skyrim LE NIF file to begin";
            info.textContent = "No file loaded";
        });

        fileInput.addEventListener("change", async event => {
            const file = event.target.files && event.target.files[0];
            if (!file) return;
            fileInput.value = "";
            status.textContent = "Reading and preparing the mesh...";
            info.textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} KB`;
            try {
                const model = parseNif(await readFile(file, "NIF"));
                viewer.setModel(model);
                message.hidden = true;
                status.textContent = `${model.triangles.toLocaleString()} triangles · ${model.materials.length} materials`;
                modelInfo = [
                    `Filename: ${file.name}`,
                    `Size: ${(file.size / 1024).toFixed(2)} KB`,
                    "Format: Skyrim LE NiTriShape",
                    `Vertices: ${model.vertices.toLocaleString()}`,
                    `Triangles: ${model.triangles.toLocaleString()}`,
                    `Materials: ${model.materials.length}`
                ].join("\n");
                info.textContent = modelInfo;
                renderMaterialControls(model.materials, viewer, materialControls, status, info, modelInfo);
            } catch (error) {
                status.textContent = error.message;
            }
        });
    }

    function renderMaterialControls(materials, viewer, container, status, info, modelInfo) {
        container.replaceChildren();
        if (materials.length === 0) {
            container.textContent = "This NIF has no supported shader materials.";
            return;
        }

        materials.forEach((material, index) => {
            const row = document.createElement("div");
            row.className = "material-control";
            const label = document.createElement("span");
            label.textContent = material.texturePath || material.name;
            const input = document.createElement("input");
            input.type = "file";
            input.accept = ".dds";
            input.hidden = true;
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = "Load DDS";
            button.addEventListener("click", () => input.click());
            input.addEventListener("change", async event => {
                const file = event.target.files && event.target.files[0];
                input.value = "";
                if (!file) return;
                status.textContent = `Loading texture for ${material.name}...`;
                try {
                    await yieldToUi();
                    const texture = parseDds(await readFile(file, "DDS texture"));
                    viewer.setMaterialTexture(index, texture);
                    material.loadedTextureName = file.name;
                    status.textContent = `${material.name} ← ${file.name} · ${texture.format} ${texture.width} × ${texture.height}`;
                    info.textContent = [
                        modelInfo,
                        ...materials
                            .filter(item => item.loadedTextureName)
                            .map(item => `Texture: ${item.name} ← ${item.loadedTextureName}`)
                    ].join("\n");
                    button.textContent = "Replace DDS";
                } catch (error) {
                    status.textContent = error.message;
                }
            });
            row.append(label, button, input);
            container.append(row);
        });
    }

    function readFile(file, description) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error(`Unable to read the selected ${description} file.`));
            reader.readAsArrayBuffer(file);
        });
    }

    function yieldToUi() {
        return new Promise(resolve => setTimeout(resolve, 0));
    }

    function isPowerOfTwo(value) {
        return (value & (value - 1)) === 0;
    }

    if (typeof module !== "undefined" && module.exports) {
        module.exports = { parseNif, parseDds };
    } else {
        startApp();
    }
})();
