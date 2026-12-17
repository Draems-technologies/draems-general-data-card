// Offline case matcher: links observations by opaque keys and returns aggregate counts only.
// Pure module: no I/O, imports, clock, randomness or evaluation of inputs.

const MAX_DISTINCT_KEYS = 16_000_000; // stays below common engine Map limits

function boundedInt(name, value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in ${min}..${max}`);
  }
}

export function createCaseMatcher({ stageCount = 3, minSystems = 2, maxRows = 500000 } = {}) {
  boundedInt("stageCount", stageCount, 1, 24);
  boundedInt("minSystems", minSystems, 1, 32);
  boundedInt("maxRows", maxRows, 1, 5_000_000);

  const ALL_STAGES = (1 << stageCount) - 1;
  const DATED = 1 << stageCount;
  const OUTCOME = 1 << (stageCount + 1);
  const systemCap = 32; // retain all supported source roles for reporting on pairs

  const ids = new Map(); // opaque key -> node index; never exposed
  const parent = [], size = [], bits = [], systems = [], anchors = [], isAnchor = [], records = [];
  let rows = 0, unkeyed = 0, overflow = 0;

  function nodeFor(key) {
    let node = ids.get(key);
    if (node === undefined) {
      node = parent.length;
      ids.set(key, node);
      parent.push(node); size.push(1); bits.push(0);
      systems.push([]); anchors.push(0); isAnchor.push(false); records.push(0);
    }
    return node;
  }

  // Iterative path halving: safe for arbitrarily deep graphs.
  function find(node) {
    while (parent[node] !== node) node = parent[node] = parent[parent[node]];
    return node;
  }

  function addSystem(root, system) {
    const list = systems[root];
    if (list.length < systemCap && !list.includes(system)) list.push(system);
  }

  // Union by size; evidence and distinct-anchor counts move to the surviving root.
  function union(a, b) {
    let x = find(a), y = find(b);
    if (x === y) return x;
    if (size[x] < size[y]) [x, y] = [y, x];
    parent[y] = x;
    size[x] += size[y];
    bits[x] |= bits[y];
    anchors[x] += anchors[y];
    records[x] += records[y];
    for (const system of systems[y]) addSystem(x, system);
    systems[y] = null;
    return x;
  }

  function add({ system, keys, stages = [], dated = false, outcome = false, anchor } = {}) {
    if (rows >= maxRows) { if (overflow < Number.MAX_SAFE_INTEGER) overflow++; return; }
    // Validate everything before changing state; errors never echo input values.
    boundedInt("system", system, 0, Number.MAX_SAFE_INTEGER);
    if (!Array.isArray(keys) || !Array.isArray(stages)) throw new TypeError("keys and stages must be arrays");
    for (const key of keys) {
      if (typeof key !== "string" || key === "") throw new TypeError("keys must be nonempty strings");
    }
    if (typeof dated !== "boolean" || typeof outcome !== "boolean") throw new TypeError("dated and outcome must be booleans");
    const anchored = anchor !== undefined && anchor !== null;
    if (anchored && !keys.includes(anchor)) throw new TypeError("anchor must be a member of keys");
    let evidence = (dated ? DATED : 0) | (outcome ? OUTCOME : 0);
    for (const stage of stages) {
      boundedInt("stage", stage, 0, stageCount - 1);
      evidence |= 1 << stage;
    }
    if (ids.size + keys.length > MAX_DISTINCT_KEYS) { overflow++; return; }

    rows++;
    if (keys.length === 0) { unkeyed++; return; }
    let root = find(nodeFor(keys[0]));
    for (let i = 1; i < keys.length; i++) root = union(root, nodeFor(keys[i]));
    bits[root] |= evidence;
    records[root]++;
    addSystem(root, system);
    if (anchored) {
      const node = ids.get(anchor);
      if (!isAnchor[node]) { isAnchor[node] = true; anchors[root]++; } // repeats count once
    }
  }

  // Read-only snapshot. cases = all distinct anchors; ambiguous = those in multi-anchor components.
  // crossSystem, missing* and stageHits cover only the (cases - ambiguous) unambiguous cases.
  // overflow = dropped rows; if nonzero, all other counts describe accepted rows only.
  function finish() {
    let cases = 0, ambiguous = 0, unanchored = 0, crossSystem = 0, complete = 0;
    let missingSystem = 0, missingStage = 0, missingDate = 0, missingOutcome = 0;
    const stageHits = new Array(stageCount).fill(0);
    const pairs = new Map();
    let matchedRows = 0, unanchoredRows = 0, ambiguousRows = 0;
    for (let root = 0; root < parent.length; root++) {
      if (parent[root] !== root) continue;
      const count = anchors[root], seen = bits[root], systemTotal = systems[root].length;
      if (count === 0) { unanchored++; unanchoredRows += records[root]; continue; }
      cases += count;
      if (count > 1) { ambiguous += count; ambiguousRows += records[root]; continue; }
      const noSystem = systemTotal < minSystems, noStage = (seen & ALL_STAGES) !== ALL_STAGES;
      const noDate = !(seen & DATED), noOutcome = !(seen & OUTCOME);
      if (systemTotal >= 2) {
        crossSystem++;
        matchedRows += records[root];
        const group = systems[root];
        for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
          const a = Math.min(group[i],group[j]), b = Math.max(group[i],group[j]);
          const key = a + '/' + b;
          if (!pairs.has(key)) pairs.set(key, {a, b, cases:0});
          pairs.get(key).cases++;
        }
      }
      if (noSystem) missingSystem++;
      if (noStage) missingStage++;
      if (noDate) missingDate++;
      if (noOutcome) missingOutcome++;
      if (!(noSystem || noStage || noDate || noOutcome || overflow)) complete++; // none if partial
      for (let s = 0; s < stageCount; s++) if (seen & (1 << s)) stageHits[s]++;
    }
    return { rows, unkeyed, overflow, cases, ambiguous, unanchored, crossSystem, complete,
      missingSystem, missingStage, missingDate, missingOutcome, stageHits,
      links:{matchedRows,unanchoredRows,ambiguousRows,pairs:[...pairs.values()].sort((x,y)=>x.a-y.a||x.b-y.b)} };
  }

  return { add, finish };
}
// Synthetic vectors (defaults; unlisted counts are 0):
// A={system:0,keys:["case:a","order:1"],stages:[0,1],dated:true,outcome:false,anchor:"case:a"}
// B={system:1,keys:["order:1"],stages:[2],dated:false,outcome:true}; C={...A,keys:["case:c","order:1"],anchor:"case:c"}
// A,B or B,A -> rows:2 cases:1 crossSystem:1 complete:1 stageHits:[1,1,1]; A,A,B -> same except rows:3
// A,B,C in any order -> rows:3 cases:2 ambiguous:2 stageHits:[0,0,0]; B alone -> rows:1 unanchored:1
// {...B,keys:[]} -> rows:1 unkeyed:1 stageHits:[0,0,0]
// maxRows:1 with A,B -> rows:1 overflow:1 cases:1 missingSystem:1 missingStage:1 missingOutcome:1 stageHits:[1,1,0]
