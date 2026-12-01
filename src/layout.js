'use strict';

// Between two members of one stack (a system column/row, or the actor zone).
const NODE_GAP = 46;
const ACTOR_GAP = 40;
// Between the actor zone and the main area.
const ZONE_GAP = 118;
// Between system groups.
const GROUP_GAP = 140;

/**
 * Stacks `items` along `stackAxis`. Returns { stack, size }: `stack` is
 * the total length of the stack, `size` the largest dimension along the
 * other axis.
 */
const SIZE = { x: 'width', y: 'height' };

function stackExtent(items, gap, stackAxis, otherAxis) {
  let total = 0;
  let maxOther = 0;
  for (const item of items) {
    total += item[SIZE[stackAxis]];
    maxOther = Math.max(maxOther, item[SIZE[otherAxis]]);
  }
  if (items.length > 1) total += (items.length - 1) * gap;
  return { stack: total, size: maxOther };
}

function offsetInStack(items, index, gap, axis) {
  let offset = 0;
  for (let step = 0; step < index; step += 1) {
    offset += items[step][SIZE[axis]] + gap;
  }
  return offset;
}

/**
 * Places a use case diagram:
 *
 * - All actors share one dedicated zone at a single side of the diagram —
 *   a column on the left for a horizontal layout, a row on top for a
 *   vertical one.
 * - Use cases are grouped by the system they are declared in (in system
 *   declaration order) and placed as a stack: a column for a horizontal
 *   layout, a row for a vertical one. Use cases not inside any system
 *   form the last group.
 * - System frames wrap their group's bounding box.
 *
 * The actor–use case associations are used to refine the order of the
 * stacks so the connecting edges cross as little as possible. The refined
 * order is only accepted when it actually reduces the number of crossings;
 * otherwise the text order is kept. Without relations the text order is
 * always kept. Every node needs `width` and `height`.
 */
function layoutUseCaseDiagram(nodes, relations, options = {}) {
  if (nodes.length === 0) {
    return { nodes: [], width: 0, height: 0, systems: [] };
  }

  const vertical = options.layout === 'vertical';
  const along = vertical ? 'y' : 'x';
  const cross = vertical ? 'x' : 'y';

  const actors = nodes.filter((node) => node.kind === 'actor');
  const useCases = nodes.filter((node) => node.kind === 'usecase');

  const nodeById = new Map(nodes.map((node) => [node.id, node]));

  const groups = (options.systems ?? [])
    .map((system) => ({
      system,
      members: (system.useCases ?? [])
        .map((id) => nodeById.get(id))
        .filter((member) => member && member.system === system.name),
    }))
    .filter((group) => group.members.length > 0);

  const freeMembers = useCases.filter((useCase) => useCase.system === null);
  if (freeMembers.length > 0) groups.push({ system: null, members: freeMembers });

  // Actor–use case associations drive the crossing-minimizing ordering.
  // Generalizations and actor-to-actor references are left out: they are
  // routed inside the actor zone and do not take part in this bipartite
  // ordering.
  const associations = (relations ?? [])
    .filter((relation) => relation && relation.kind === 'association')
    .map((relation) => ({
      source: nodeById.get(relation.source),
      target: nodeById.get(relation.target),
    }))
    .filter(
      (edge) =>
        edge.source &&
        edge.target &&
        edge.source.kind === 'actor' &&
        edge.target.kind === 'usecase',
    );

  const place = () => {
    const zone = stackExtent(actors, ACTOR_GAP, cross, along);
    let mainStack = 0;
    let mainSize = 0;
    for (const group of groups) {
      const extent = stackExtent(group.members, NODE_GAP, cross, along);
      mainStack = Math.max(mainStack, extent.stack);
      mainSize += extent.size;
    }
    if (groups.length > 1) mainSize += (groups.length - 1) * GROUP_GAP;

    const hasBoth = actors.length > 0 && groups.length > 0;
    const totalStack = Math.max(mainStack, zone.stack);

    // The actor zone sits at the start of the main axis (left / top),
    // centered along the cross axis.
    const zoneOrigin = { x: 0, y: 0 };
    zoneOrigin[along] = 0;
    zoneOrigin[cross] = (totalStack - zone.stack) / 2;

    const mainOrigin = { x: 0, y: 0 };
    mainOrigin[along] = zone.size + (hasBoth ? ZONE_GAP : 0);
    mainOrigin[cross] = (totalStack - mainStack) / 2;

    actors.forEach((actor, index) => {
      actor[along] = zoneOrigin[along];
      actor[cross] = zoneOrigin[cross] + offsetInStack(actors, index, ACTOR_GAP, cross);
    });

    let groupOffset = 0;
    groups.forEach((group, index) => {
      const extent = stackExtent(group.members, NODE_GAP, cross, along);
      const memberStart = mainOrigin[cross] + (mainStack - extent.stack) / 2;
      group.members.forEach((member, memberIndex) => {
        member[along] = mainOrigin[along] + groupOffset;
        member[cross] =
          memberStart + offsetInStack(group.members, memberIndex, NODE_GAP, cross);
      });
      groupOffset +=
        extent.size + (index < groups.length - 1 ? GROUP_GAP : 0);
    });
  };

  const crossCenter = (node) => node[cross] + node[SIZE[cross]] / 2;

  /**
   * Barycenter keys for the current positions: an actor is pulled towards
   * the average cross position of its use cases and a use case towards the
   * average cross position of its actors. Nodes without relations keep
   * their current position, and ties keep the existing order.
   */
  const barycenterKeys = () => {
    const actorSum = new Map();
    const actorCount = new Map();
    const useCaseSum = new Map();
    const useCaseCount = new Map();

    for (const { source, target } of associations) {
      const sourceCenter = crossCenter(source);
      const targetCenter = crossCenter(target);
      actorSum.set(source.id, (actorSum.get(source.id) ?? 0) + targetCenter);
      actorCount.set(source.id, (actorCount.get(source.id) ?? 0) + 1);
      useCaseSum.set(target.id, (useCaseSum.get(target.id) ?? 0) + sourceCenter);
      useCaseCount.set(target.id, (useCaseCount.get(target.id) ?? 0) + 1);
    }

    const keys = new Map();
    for (const node of nodes) {
      const sum = node.kind === 'actor' ? actorSum.get(node.id) : useCaseSum.get(node.id);
      const count =
        node.kind === 'actor' ? actorCount.get(node.id) : useCaseCount.get(node.id);
      keys.set(node.id, count ? sum / count : crossCenter(node));
    }
    return keys;
  };

  const sortByKey = (items, keys) => {
    const keyed = items.map((item, index) => ({
      item,
      index,
      key: keys.get(item.id),
    }));
    keyed.sort((a, b) => a.key - b.key || a.index - b.index);
    items.splice(0, items.length, ...keyed.map((entry) => entry.item));
  };

  const countCrossings = () => {
    const center = (node) => ({
      x: node.x + node.width / 2,
      y: node.y + node.height / 2,
    });
    const orient = (a, b, c) =>
      (c.y - a.y) * (b.x - a.x) - (b.y - a.y) * (c.x - a.x);
    const intersects = (firstA, firstB, secondA, secondB) =>
      orient(firstA, firstB, secondA) * orient(firstA, firstB, secondB) < 0 &&
      orient(secondA, secondB, firstA) * orient(secondA, secondB, firstB) < 0;

    const edges = associations.map(({ source, target }) => ({
      sourceId: source.id,
      targetId: target.id,
      a: center(source),
      b: center(target),
    }));

    let crossings = 0;
    for (let first = 0; first < edges.length; first += 1) {
      for (let second = first + 1; second < edges.length; second += 1) {
        if (
          edges[first].sourceId === edges[second].sourceId ||
          edges[first].targetId === edges[second].targetId
        ) {
          continue;
        }
        if (intersects(edges[first].a, edges[first].b, edges[second].a, edges[second].b)) {
          crossings += 1;
        }
      }
    }
    return crossings;
  };

  const snapshotOrder = () => ({
    actors: [...actors],
    groups: groups.map((group) => [...group.members]),
  });

  const restoreOrder = (snapshot) => {
    actors.splice(0, actors.length, ...snapshot.actors);
    snapshot.groups.forEach((members, index) => {
      groups[index].members.splice(
        0,
        groups[index].members.length,
        ...members,
      );
    });
  };

  place();
  let bestOrder = snapshotOrder();
  let bestCrossings = countCrossings();

  const MAX_OPTIMIZED_EDGES = 1000;

  // Reorder one layer at a time, holding the other fixed: reordering both
  // from the same snapshot makes the two layers swap ends every pass
  // instead of settling. Only arrangements that reduce the crossing count
  // are kept, and the best one wins; a diagram whose text order is already
  // crossing-free therefore stays untouched. The pair check below is
  // quadratic in the edge count, so very dense diagrams are left as-is.
  if (
    associations.length > 0 &&
    associations.length <= MAX_OPTIMIZED_EDGES
  ) {
    for (
      let pass = 0;
      pass < 4 && bestCrossings > 0;
      pass += 1
    ) {
      sortByKey(actors, barycenterKeys());
      place();

      const keys = barycenterKeys();
      for (const group of groups) {
        sortByKey(group.members, keys);
      }
      place();

      const crossings = countCrossings();
      if (crossings < bestCrossings) {
        bestOrder = snapshotOrder();
        bestCrossings = crossings;
      }
    }
  }

  restoreOrder(bestOrder);
  place();

  // System frames wrap the members' bounding box.
  const boxes = (options.systems ?? []).map((system) => {
    const members = (system.useCases ?? [])
      .map((id) => nodeById.get(id))
      .filter((member) => member && member.system === system.name);

    if (members.length === 0) {
      return { ...system, x: 0, y: 0, width: 0, height: 0 };
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const member of members) {
      minX = Math.min(minX, member.x);
      minY = Math.min(minY, member.y);
      maxX = Math.max(maxX, member.x + member.width);
      maxY = Math.max(maxY, member.y + member.height);
    }

    return {
      ...system,
      x: minX - SYSTEM_PADDING_X,
      y: minY - SYSTEM_TITLE_HEIGHT,
      width: maxX - minX + SYSTEM_PADDING_X * 2,
      height: maxY - minY + SYSTEM_TITLE_HEIGHT + SYSTEM_PADDING_BOTTOM,
    };
  }).filter((box) => box.width > 0 && box.height > 0);

  return normalizeNodes({ nodes, systems: boxes });
}

/**
 * Shifts everything so the smallest coordinate is zero and reports the
 * resulting canvas size (including the frames).
 */
function normalizeNodes({ nodes, systems }) {
  let minX = Infinity;
  let minY = Infinity;

  for (const node of nodes) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
  }
  for (const box of systems) {
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
  }

  const positioned = nodes.map((node) => ({
    ...node,
    x: node.x - minX,
    y: node.y - minY,
  }));
  const systemBoxes = systems.map((box) => ({
    ...box,
    x: box.x - minX,
    y: box.y - minY,
  }));

  let width = Math.max(...positioned.map((node) => node.x + node.width), 0);
  let height = Math.max(...positioned.map((node) => node.y + node.height), 0);
  for (const box of systemBoxes) {
    width = Math.max(width, box.x + box.width);
    height = Math.max(height, box.y + box.height);
  }

  return {
    nodes: positioned,
    width: Math.round(width),
    height: Math.round(height),
    systems: systemBoxes,
  };
}
