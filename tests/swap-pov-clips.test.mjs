import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { python, pythonMissing } from './python.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NEEDS_PYTHON = { skip: pythonMissing('numpy') }

const PY_HARNESS = String.raw`
import importlib.util, json, struct, sys
from pathlib import Path
import numpy as np

repo = Path(sys.argv[1])
tmp = Path(sys.argv[2])
mode = sys.argv[3]

def load_module(name, relative):
    spec = importlib.util.spec_from_file_location(name, repo / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

swap = load_module("swap_pov_clips", "tools/cs2/swap-pov-clips.py")
base = swap.load_base()

def write_glb(path, doc, data=b""):
    data = bytes(data) + b"\0" * (-len(data) % 4)
    document = dict(doc)
    document["asset"] = {"version": "2.0"}
    document["buffers"] = [{"byteLength": len(data)}]
    meta = json.dumps(document, separators=(",", ":")).encode()
    meta += b" " * (-len(meta) % 4)
    total = 28 + len(meta) + len(data)
    raw = (struct.pack("<4sII", b"glTF", 2, total) +
           struct.pack("<I4s", len(meta), b"JSON") + meta +
           struct.pack("<I4s", len(data), b"BIN\0") + data)
    Path(path).write_bytes(raw)

def quat_matrix(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ], dtype=np.float64)

def node_matrix(node):
    matrix = np.eye(4, dtype=np.float64)
    matrix[:3, :3] = quat_matrix(node.get("rotation", [0, 0, 0, 1]))
    matrix[:3, 3] = node.get("translation", [0, 0, 0])
    return matrix

def quat_mul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]

class Builder:
    def __init__(self):
        self.data = bytearray()
        self.doc = {"scene": 0, "scenes": [{"nodes": []}], "nodes": [],
                    "accessors": [], "bufferViews": [], "animations": []}

    def accessor(self, values, kind):
        arr = np.asarray(values, dtype="<f4")
        if arr.ndim == 1:
            arr = arr.reshape(-1, 1)
        offset = len(self.data)
        raw = arr.tobytes()
        self.data.extend(raw)
        self.data.extend(b"\0" * (-len(self.data) % 4))
        self.doc["bufferViews"].append(
            {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)})
        item = {"bufferView": len(self.doc["bufferViews"]) - 1, "componentType": 5126,
                "count": int(arr.shape[0]), "type": kind}
        if kind == "SCALAR":
            item["min"] = [float(arr[0, 0])]
            item["max"] = [float(arr[-1, 0])]
        self.doc["accessors"].append(item)
        return len(self.doc["accessors"]) - 1

    def add_clip(self, name, tracks):
        samplers, channels, targets = [], [], set()
        duration = 0.0
        for node, prop, keys in tracks:
            times = np.array([time for time, _ in keys], dtype="<f4")
            values = np.array([value for _, value in keys], dtype="<f4")
            kind = {"translation": "VEC3", "rotation": "VEC4", "scale": "VEC3"}[prop]
            samplers.append({"input": self.accessor(times, "SCALAR"),
                             "output": self.accessor(values, kind),
                             "interpolation": "LINEAR"})
            channels.append({"sampler": len(samplers) - 1,
                             "target": {"node": node, "path": prop}})
            duration = max(duration, float(times[-1]))
            targets.add(node)
        self.doc["animations"].append(
            {"name": name, "samplers": samplers, "channels": channels})
        return {"name": name, "duration": duration, "channels": len(channels),
                "targets": len(targets)}

if mode == "transform":
    q_arm = [0.0, 0.3826834323650898, 0.0, 0.9238795325112867]
    t_arm = [0.02, -0.01, 0.03]
    q_weapon = [-0.5, -0.5, -0.5, 0.5]
    t_weapon = [-0.004903525, 0.3150511, 0.46316564]
    q_muzzle = [0.0, 0.0, 0.3826834323650898, 0.9238795325112867]
    t_muzzle = [-0.0011827776907011867, 0.3137938678264618, 0.9316743016242981]
    held = {
        "nodes": [
            {"name": "HeldModel", "children": [1, 5]},
            {"name": "weapon_rif_test", "translation": t_arm, "rotation": q_arm,
             "children": [2]},
            {"name": "weapon", "translation": t_weapon, "rotation": q_weapon,
             "children": [3, 4]},
            {"name": "weapon_offset"},
            {"name": "bolt"},
            {"name": "Muzzle", "translation": t_muzzle, "rotation": q_muzzle},
        ],
        "scene": 0, "scenes": [{"nodes": [0]}],
    }
    template = {"nodes": [{"name": "wpn"}], "scene": 0, "scenes": [{"nodes": [0]}]}
    held_path = tmp / "held.glb"
    template_path = tmp / "template.glb"
    write_glb(held_path, held)
    write_glb(template_path, template)
    model = base.Model(template_path)
    gun = base.Model(held_path)
    merged_start, by_name, moved = swap.attach_weapon(model, gun, "wpn", base)
    nodes = model.doc["nodes"]
    muzzle_index = by_name["Muzzle"]
    weapon_index = by_name["Weapon_weapon"]
    weapon_in_held = node_matrix(held["nodes"][1]) @ node_matrix(held["nodes"][2])
    muzzle_in_held = node_matrix(held["nodes"][5])
    expected_translation = (
        np.linalg.inv(weapon_in_held) @ muzzle_in_held @ np.array([0.0, 0.0, 0.0, 1.0]))[:3]
    q_weapon_held = quat_mul(q_arm, q_weapon)
    inv_q_weapon = [-q_weapon_held[0], -q_weapon_held[1], -q_weapon_held[2], q_weapon_held[3]]
    expected_rotation = quat_mul(inv_q_weapon, q_muzzle)
    # The old hand-expanded quaternion product from swap-pov-clips.py, kept as the regression baseline.
    x, y, z, w = q_weapon
    dx, dy, dz = (t_muzzle[k] - t_weapon[k] for k in range(3))
    ix, iy, iz, iw = -x, -y, -z, w
    rx = iw * dx + iy * dz - iz * dy
    ry = iw * dy + iz * dx - ix * dz
    rz = iw * dz + ix * dy - iy * dx
    rw = -ix * dx - iy * dy - iz * dz
    old = [rx * -iw + rw * -ix + ry * -iz - rz * -iy,
           ry * -iw + rw * -iy + rz * -ix - rx * -iz,
           rz * -iw + rw * -iz + rx * -iy - ry * -ix]
    got = nodes[muzzle_index]
    parent = next(index for index, node in enumerate(nodes)
                  if muzzle_index in node.get("children", []))
    rotation_error = float(np.abs(
        quat_matrix(got.get("rotation", [0, 0, 0, 1])) - quat_matrix(expected_rotation)).max())
    result = {
        "moved": moved, "muzzle_index": muzzle_index, "weapon_index": weapon_index,
        "parent": nodes[parent].get("name"), "parent_is_weapon": parent == weapon_index,
        "translation": got.get("translation"),
        "expected_translation": expected_translation.tolist(),
        "translation_error": float(np.linalg.norm(np.array(got["translation"]) - expected_translation)),
        "rotation_error": rotation_error,
        "old_translation": old,
        "old_expected_distance": float(np.linalg.norm(np.array(old) - expected_translation)),
    }
elif mode == "no_muzzle":
    held = {
        "nodes": [
            {"name": "HeldModel", "children": [1]},
            {"name": "weapon", "translation": [0.1, 0.2, 0.3], "children": [2]},
            {"name": "weapon_offset"},
        ],
        "scene": 0, "scenes": [{"nodes": [0]}],
    }
    template = {"nodes": [{"name": "wpn"}], "scene": 0, "scenes": [{"nodes": [0]}]}
    held_path = tmp / "held-knife.glb"
    template_path = tmp / "template-knife.glb"
    write_glb(held_path, held)
    write_glb(template_path, template)
    model = base.Model(template_path)
    gun = base.Model(held_path)
    merged_start, by_name, moved = swap.attach_weapon(model, gun, "wpn", base)
    result = {
        "moved": moved,
        "has_muzzle": any(node.get("name") == "Muzzle" for node in model.doc["nodes"]),
        "expectation": swap.muzzle_expectation(gun, base),
        "by_name": sorted(by_name),
    }
else:
    expected_local = [0.46850866, 0.00372075, -0.00125723]
    muzzle_translation = list(expected_local)
    if mode == "verify_error":
        muzzle_translation[0] += 0.01
    nodes = [
        {"name": "wpn", "children": [1]},
        {"name": "Weapon_HeldModel", "children": [2]},
        {"name": "Weapon_weapon", "translation": [-0.004903525, 0.3150511, 0.46316564],
         "rotation": [-0.5, -0.5, -0.5, 0.5], "children": [3, 4, 5, 6]},
        {"name": "Weapon_bolt"},
        {"name": "Weapon_clip"},
        {"name": "Weapon_trigger"},
        {"name": "Muzzle", "translation": muzzle_translation},
    ]
    if mode == "verify_multi":
        nodes[2]["children"].append(7)
        nodes.append({"name": "Muzzle", "translation": [0.0, 0.0, 0.0]})
    elif mode == "verify_missing":
        nodes[2]["children"].remove(6)
        nodes[6]["name"] = "MuzzleGone"
    builder = Builder()
    builder.doc["nodes"] = nodes
    builder.doc["scenes"][0]["nodes"] = [0]
    rows = [
        builder.add_clip("idle", [
            (2, "translation", [(0.0, [0.0, 0.0, 0.0]), (1 / 30, [0.0, 0.0, 0.0])]),
            (2, "rotation", [(0.0, [0.0, 0.0, 0.0, 1.0]), (1 / 30, [0.0, 0.0, 0.0, 1.0])]),
        ]),
        builder.add_clip("equip", [
            (3, "translation", [(0.0, [0.0, 0.0, 0.0]), (1.0, [0.05, 0.0, 0.0])]),
        ]),
        builder.add_clip("fire", [
            (3, "translation", [(0.0, [0.0, 0.0, 0.0]), (0.4, [0.0, 0.0, 0.0])]),
        ]),
        builder.add_clip("reload", [
            (4, "translation", [(0.0, [0.0, 0.0, 0.0]), (2.0, [0.36, 0.0, 0.0])]),
        ]),
        builder.add_clip("inspect", [
            (2, "translation", [(0.0, [0.0, 0.0, 0.0]), (0.2, [0.0, 0.0, 0.0])]),
        ]),
    ]
    out_path = tmp / "out.glb"
    write_glb(out_path, builder.doc, builder.data)
    metrics = {}
    try:
        swap.verify(out_path, rows, 1, "gun",
                    muzzle_expected={"translation": expected_local}, metrics=metrics)
        result = {"passed": True, "muzzle": metrics.get("muzzle"),
                  "tolerance": swap.MUZZLE_FRAME_TOLERANCE}
    except SystemExit as error:
        result = {"passed": False, "error": str(error)}

print(json.dumps(result))
`

function runHarness(mode, directory) {
  const result = spawnSync(python, ['-c', PY_HARNESS, root, directory, mode], {
    encoding: 'utf8',
    cwd: root,
    timeout: 120000,
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`python harness ${mode} failed (${result.status}):\n${result.stderr}\n${result.stdout}`)
  }
  const lines = result.stdout.trim().split(/\r?\n/)
  return JSON.parse(lines[lines.length - 1])
}

function withTemp(run) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'swap-pov-clips-'))
  try {
    return run(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

test('gun profile computes the merged Muzzle as inverse(bind_weapon_in_held) * muzzle_in_held', NEEDS_PYTHON, () => {
  const result = withTemp(directory => runHarness('transform', directory))
  assert.equal(result.moved, result.muzzle_index)
  assert.equal(result.parent, 'Weapon_weapon')
  assert.equal(result.parent_is_weapon, true)
  assert.ok(result.translation_error < 1e-9,
    `Muzzle translation error ${result.translation_error} for ${JSON.stringify(result.translation)} vs ${JSON.stringify(result.expected_translation)}`)
  assert.ok(result.rotation_error < 1e-6, `Muzzle rotation error ${result.rotation_error}`)
  // The old hand-expanded quaternion math is the regression: it disagrees by hundreds of mm.
  assert.ok(result.old_expected_distance > 0.1,
    `old hand-expanded math unexpectedly close: ${result.old_expected_distance}`)
})

test('gun profile leaves a held model without Muzzle unchanged (knife behavior preserved)', NEEDS_PYTHON, () => {
  const result = withTemp(directory => runHarness('no_muzzle', directory))
  assert.equal(result.moved, null)
  assert.equal(result.has_muzzle, false)
  assert.equal(result.expectation, null)
  assert.ok(result.by_name.includes('Weapon_weapon'))
  assert.ok(result.by_name.includes('Weapon_HeldModel'))
})

test('verify() passes a corrected Muzzle frame and reports the runtime frame error', NEEDS_PYTHON, () => {
  const result = withTemp(directory => runHarness('verify_ok', directory))
  assert.equal(result.passed, true, result.error)
  assert.ok(result.muzzle, 'muzzle metrics missing')
  assert.equal(result.muzzle.parent, 'Weapon_weapon')
  assert.ok(result.muzzle.frame_error_m <= result.tolerance,
    `frame error ${result.muzzle.frame_error_m} > ${result.tolerance}`)
})

test('verify() fails when the Muzzle runtime frame error exceeds tolerance', NEEDS_PYTHON, () => {
  const result = withTemp(directory => runHarness('verify_error', directory))
  assert.equal(result.passed, false)
  assert.match(result.error, /Muzzle runtime frame error/)
})

test('verify() fails when the output has multiple Muzzle nodes', NEEDS_PYTHON, () => {
  const result = withTemp(directory => runHarness('verify_multi', directory))
  assert.equal(result.passed, false)
  assert.match(result.error, /multiple Muzzle nodes/)
})

test('verify() fails a gun output with no Muzzle node', NEEDS_PYTHON, () => {
  const result = withTemp(directory => runHarness('verify_missing', directory))
  assert.equal(result.passed, false)
  assert.match(result.error, /no Muzzle node/)
})
