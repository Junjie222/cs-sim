"""Reads Valve KeyValues and VMT materials, with Patch materials resolved (include, insert, replace)."""
import re

TOKEN = re.compile(r'//[^\n]*|"((?:[^"\\\n]|\\.)*)"?|([{}])|(\[[^\]\n]*\])(?=\s|$)|([^\s{}"]+)')
# Keys behind a platform or quality test ("srgb?$basetexture"): what a PC at high settings takes.
TRUE_TESTS = {'srgb', 'gpu>=1', 'gpu>=2', 'gpu>=3', 'cpu>=1', 'highfill', 'dx9'}


def parse_keyvalues(text):
    """A KeyValues text as nested lists of (key, value) pairs, keys lower-cased, values strings or lists."""
    stack = [[]]
    key = None
    for match in TOKEN.finditer(text.replace('\0', '')):
        token = match[0]
        if token.startswith('//'):
            continue
        if match[2] == '{':
            stack.append([])
            stack[-2].append((key.lower() if key is not None else '', stack[-1]))
            key = None
        elif match[2] == '}':
            if len(stack) > 1:
                stack.pop()
            key = None
        elif match[3] and match[3][1:2] in '$!' and key is None:
            # A platform condition after a pair ([$X360], [!$PS3]) drops the pair when it does not hold on a PC.
            condition = match[3][1:-1].lower()
            if re.search(r'(?<!!)\$(x360|ps3|gameconsole|osx|posix)', condition) and stack[-1]:
                stack[-1].pop()
        else:
            value = match[1] if match[1] is not None else (match[3] or match[4])
            if key is None:
                key = value
            else:
                stack[-1].append((key.lower(), value))
                key = None
    return stack[0]


def find(pairs, key, default=None):
    for name, value in pairs or []:
        if name == key:
            return value
    return default


def flatten(pairs):
    """The parameters of a shader block as {key: value}: the first of a repeated key counts."""
    out = {}
    for key, value in pairs:
        if isinstance(value, list):
            # Shader fallback blocks ("LightmappedGeneric_HDR_dx9", ">=DX90") extend the material on this hardware.
            if key in ('proxies',) or not re.search(r'dx9|hdr|>=', key) or re.search(r'<|dx8|dx7|dx6|_nobump', key):
                continue
            for name, inner in flatten(value).items():
                out[name] = inner
            continue
        test, _, plain = key.partition('?')
        if plain:
            if test.startswith('!') or test not in TRUE_TESTS:
                continue
            out[plain] = value
            continue
        out.setdefault(key, value)
    return out


class Material:
    """A resolved VMT: shader (lower-case) and parameters (keys lower-case, values as written)."""

    def __init__(self, name, shader, params, proxies=(), found=True):
        self.name, self.shader, self.params, self.proxies, self.found = name, shader, params, proxies, found

    def texture(self, key):
        """A texture parameter as a materials-relative path without its extension, or None."""
        value = self.params.get(key)
        if not isinstance(value, str) or not value.strip():
            return None
        value = value.strip().replace('\\', '/').lower().lstrip('/')
        if value.endswith('.vtf'):
            value = value[:-4]
        return None if value in ('env_cubemap', '') or value.startswith('_rt') else value

    def number(self, key, default=0.0):
        value = self.params.get(key)
        if isinstance(value, str):
            match = re.search(r'-?\d*\.?\d+(?:e[-+]?\d+)?', value, re.I)
            if match:
                return float(match[0])
        return default

    def flag(self, key):
        return self.number(key) != 0

    def color(self, key, default=(1.0, 1.0, 1.0)):
        """A colour as written: [r g b] is linear-ish 0..1 factors, {r g b} is bytes."""
        value = self.params.get(key)
        if not isinstance(value, str):
            return tuple(default)
        parts = [float(v) for v in re.findall(r'-?\d*\.?\d+(?:e[-+]?\d+)?', value, re.I)]
        if not parts:
            return tuple(default)
        if len(parts) < 3:
            parts = [parts[0]] * 3
        return tuple(v / 255 for v in parts[:3]) if '{' in value else tuple(parts[:3])

    def transform(self, key):
        """A texture transform as ((a, b, c), (d, e, f)) applied to (u, v), or None when it is the identity."""
        value = self.params.get(key)
        if not isinstance(value, str):
            return None
        found = {name: [float(v) for v in re.findall(r'-?\d*\.?\d+(?:e[-+]?\d+)?', rest, re.I)]
                 for name, rest in re.findall(r'(center|scale|rotate|translate)\s+((?:-?[\d.]+(?:e[-+]?\d+)?\s*)+)', value, re.I)}
        import math
        cx, cy = (found.get('center') or [0.5, 0.5])[:2]
        scale = found.get('scale') or [1, 1]
        sx, sy = scale[0], scale[1] if len(scale) > 1 else scale[0]
        angle = math.radians((found.get('rotate') or [0])[0])
        tx, ty = ((found.get('translate') or [0, 0]) + [0])[:2]
        if (sx, sy, angle, tx, ty) == (1, 1, 0, 0, 0):
            return None
        # Scaled, then turned about the centre, then moved.
        c, s = math.cos(angle), math.sin(angle)
        a, b, d, e = c * sx, -s * sy, s * sx, c * sy
        return (a, b, cx + tx - a * cx - b * cy), (d, e, cy + ty - d * cx - e * cy)


def braces(text):
    """Colour values written {255 255 255} without quotes would read as blocks; quoted ones are fine as they are."""
    return re.sub(r'(?m)^(\s*"?\$[\w]+"?\s+)\{([\d.\s-]+)\}', r'\1"{\2}"', text)


def load(files, name, depth=0):
    """The material `name` (materials-relative, no extension) from `files.read(path)`, patches applied."""
    path = f'materials/{name}.vmt'
    data = files.read(path)
    if data is None or depth > 8:
        return Material(name, '', {}, found=False)
    tree = parse_keyvalues(braces(data.decode('utf-8', 'replace').lstrip('\ufeff')))
    if not tree:
        return Material(name, '', {}, found=False)
    shader, body = next(((key, value) for key, value in tree if isinstance(value, list)), ('', []))
    if shader == 'patch':
        include = find(body, 'include') or ''
        include = include.replace('\\', '/').lower()
        if include.startswith('materials/'):
            include = include[len('materials/'):]
        if include.endswith('.vmt'):
            include = include[:-4]
        base = load(files, include, depth + 1)
        params = dict(base.params)
        for block in ('insert', 'replace'):
            for key, value in flatten(find(body, block) or []).items() if isinstance(find(body, block), list) else ():
                params[key] = value
        return Material(name, base.shader, params, base.proxies, base.found)
    proxies = find(body, 'proxies')
    return Material(name, shader, flatten(body), proxies if isinstance(proxies, list) else (), True)
