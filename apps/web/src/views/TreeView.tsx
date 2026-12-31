import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ChevronRight,
  ChevronDown,
  Maximize2,
  Minimize2,
  ListTree,
  GitBranch,
  Search,
  Scan,
} from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { ConfidenceTag } from '../components/Badges.js';

interface TreePerson {
  id: string;
  displayName: string;
  birthDate: string | null;
  deathDate: string | null;
  birthPlace: string | null;
  living: boolean;
  confidence: string;
  famousRelative: boolean;
}

interface TreeUnion {
  id: string;
  side: string;
  branchClass: 'pat' | 'mat' | 'mix' | 'root' | 'sib';
  unionType?: 'marriage' | 'partnership' | 'unknown';
  partnerAId: string | null;
  partnerBId: string | null;
  unknownLabel: string | null;
  marriageLine: string;
  displayLine?: string;
  noteMd: string;
  childrenText: string;
  directChildId: string | null;
  fatherUnionId: string | null;
  motherUnionId: string | null;
  famousOnly: boolean;
  layout?: {
    role: 'direct' | 'attached' | 'collateral' | 'root';
    anchorPersonId?: string;
    anchorUnionId?: string;
    attachmentSide?: 'left' | 'right';
    generation?: number;
    sortOrder: number;
  };
}

interface AttachedBranch {
  union: TreeUnion;
  relationLabel: string;
  placement: 'child-gen' | 'same-gen';
  alwaysVisible?: boolean;
  isAttachedSpouse?: boolean;
}

const TIER_DOT: Record<string, { color: string; label: string }> = {
  verified: { color: '#5c8a5c', label: 'Record-verified' },
  family: { color: '#5b7d9e', label: 'Family-confirmed' },
  open: { color: '#c08b3e', label: 'Open lead' },
  unknown: { color: '#a6adb8', label: 'Not yet known' },
};

const GEN_LABELS = [
  'Root',
  'Parents',
  'Grandparents',
  'Great-Grandparents',
  '2× Great',
  '3× Great',
  '4× Great',
  '5× Great',
];

function yearOf(dateStr: string | null): string {
  if (!dateStr) return '';
  return dateStr.slice(0, 4);
}

function lifespanText(p: TreePerson): string {
  const b = yearOf(p.birthDate);
  const d = yearOf(p.deathDate);
  if (p.living) return b ? `b. ${b} · Living` : 'Living';
  if (b && d) return `${b} – ${d}`;
  if (b) return `b. ${b}`;
  if (d) return `d. ${d}`;
  return '';
}

function getBranchInk(u: TreeUnion): string {
  if (u.unknownLabel) return 'var(--ink-unknown)';
  if (u.branchClass === 'root') return 'var(--ink-root)';
  if (u.branchClass === 'pat') return u.side === 'line_b' ? 'var(--ink-pat-b)' : 'var(--ink-pat-a)';
  if (u.branchClass === 'mat') return u.side === 'line_b' ? 'var(--ink-mat-b)' : 'var(--ink-mat-a)';
  if (u.branchClass === 'sib') return 'var(--ink-unknown)';
  return 'var(--ink-mix)';
}

function attachCollateralUnions(
  collateral: TreeUnion[],
  reachableIds: Set<string>,
  byId: Map<string, TreeUnion>,
  people: Record<string, TreePerson>,
): Map<string, AttachedBranch[]> {
  const attached = new Map<string, AttachedBranch[]>();
  const add = (hostId: string, branch: AttachedBranch) => {
    const list = attached.get(hostId) || [];
    list.push(branch);
    attached.set(hostId, list);
  };

  const primaryUnions = Array.from(reachableIds)
    .map((id) => byId.get(id)!)
    .filter(Boolean);

  for (const cu of collateral) {
    // 0. Curated attached-spouse union (Spec Revision 1.1-unions §10.2) — ALWAYS visible, never hidden behind hover/toggle
    if (cu.layout?.role === 'attached' && cu.layout.anchorUnionId && reachableIds.has(cu.layout.anchorUnionId)) {
      add(cu.layout.anchorUnionId, {
        union: cu,
        relationLabel: '&',
        placement: 'same-gen',
        alwaysVisible: true,
        isAttachedSpouse: true,
      });
      continue;
    }

    if (cu.fatherUnionId && reachableIds.has(cu.fatherUnionId)) {
      add(cu.fatherUnionId, { union: cu, relationLabel: 'Sibling / Child', placement: 'child-gen' });
      continue;
    }
    if (cu.motherUnionId && reachableIds.has(cu.motherUnionId)) {
      add(cu.motherUnionId, { union: cu, relationLabel: 'Sibling / Child', placement: 'child-gen' });
      continue;
    }

    const sharedHost = primaryUnions.find(
      (pu) =>
        (cu.partnerAId && (pu.partnerAId === cu.partnerAId || pu.partnerBId === cu.partnerAId)) ||
        (cu.partnerBId && (pu.partnerAId === cu.partnerBId || pu.partnerBId === cu.partnerBId)),
    );
    if (sharedHost) {
      add(sharedHost.id, { union: cu, relationLabel: 'Other marriage', placement: 'same-gen' });
      continue;
    }

    const partners = [cu.partnerAId, cu.partnerBId]
      .map((id) => (id ? people[id] : null))
      .filter((p): p is TreePerson => Boolean(p));

    let matchedParent: TreeUnion | null = null;
    for (const pu of primaryUnions) {
      if (!pu.childrenText) continue;
      const childTokens = pu.childrenText
        .split(/[·,]/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      for (const p of partners) {
        const firstWord = p.displayName.split(/\s+/)[0].toLowerCase();
        const firstTwo = p.displayName.split(/\s+/).slice(0, 2).join(' ').toLowerCase();
        if (
          childTokens.some(
            (tok) =>
              tok === firstWord ||
              tok.startsWith(firstWord + ' ') ||
              firstTwo.startsWith(tok.replace(/\.$/, '')),
          )
        ) {
          const puPartners = [pu.partnerAId, pu.partnerBId]
            .map((id) => (id ? people[id]?.displayName.toLowerCase() || '' : ''))
            .join(' ');
          const pLast = p.displayName.split(/\s+/).slice(-1)[0].toLowerCase();
          if (puPartners.includes(pLast) || (p.id.includes('hale') && pu.id.includes('hale'))) {
            matchedParent = pu;
            break;
          }
        }
      }
      if (matchedParent) break;
    }

    if (matchedParent) {
      add(matchedParent.id, { union: cu, relationLabel: 'Child / Sibling', placement: 'child-gen' });
      continue;
    }

    const surnameHost = primaryUnions.find((pu) => {
      const puLastNames = [pu.partnerAId, pu.partnerBId]
        .map((id) => {
          const name = id ? people[id]?.displayName || '' : '';
          const clean = name.replace(/\([^)]*\)/g, '').trim();
          return clean.split(/\s+/).slice(-1)[0]?.toLowerCase() || '';
        })
        .filter(Boolean);
      return partners.some((p) => {
        const clean = p.displayName.replace(/\([^)]*\)/g, '').trim();
        const last = clean.split(/\s+/).slice(-1)[0]?.toLowerCase() || '';
        return last.length > 3 && puLastNames.includes(last);
      });
    });

    if (surnameHost) {
      add(surnameHost.id, { union: cu, relationLabel: 'Collateral branch', placement: 'same-gen' });
    }
  }

  return attached;
}

export function TreeView({
  onOpenPerson,
  initialSide,
  initialMode,
  focusPersonSlug,
}: {
  onOpenPerson: (slug: string) => void;
  initialSide?: 'both' | 'line_a' | 'line_b';
  initialMode?: 'canvas' | 'outline';
  focusPersonSlug?: string | null;
}) {
  const [side, setSide] = useState<'both' | 'line_a' | 'line_b'>(initialSide || 'both');
  // Auto-default to mobile-friendly Outline view on narrow screens (<640px)
  const [viewMode, setViewMode] = useState<'canvas' | 'outline'>(() =>
    initialMode || (typeof window !== 'undefined' && window.innerWidth < 640 ? 'outline' : 'canvas'),
  );

  useEffect(() => {
    if (initialSide) setSide(initialSide);
  }, [initialSide]);
  useEffect(() => {
    if (initialMode) setViewMode(initialMode);
  }, [initialMode]);
  const [unions, setUnions] = useState<TreeUnion[]>([]);
  const [people, setPeople] = useState<Record<string, TreePerson>>({});
  const [loading, setLoading] = useState(true);

  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [expandedBranches, setExpandedBranches] = useState<Set<string>>(new Set());
  const [hoveredUnionId, setHoveredUnionId] = useState<string | null>(null);
  const [highlightedUnionId, setHighlightedUnionId] = useState<string | null>(null);
  const [focusTargetId, setFocusTargetId] = useState<string | null>(null);
  const [jumpQuery, setJumpQuery] = useState('');

  const [zoom, setZoom] = useState(0.95);
  const [showTreeTip, setShowTreeTip] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('familytree_hide_tree_tip') !== '1';
    } catch {
      return true;
    }
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{ active: boolean; startX: number; startY: number; scrollLeft: number; scrollTop: number }>({
    active: false,
    startX: 0,
    startY: 0,
    scrollLeft: 0,
    scrollTop: 0,
  });

  useEffect(() => {
    setLoading(true);
    apiFetch<{ unions: TreeUnion[]; people: Record<string, TreePerson> }>(`/api/v1/tree?side=${side}`)
      .then((res) => {
        setUnions(res.unions);
        setPeople(res.people);
        const map = new Map(res.unions.map((u) => [u.id, u]));
        const root = res.unions.find((u) => u.branchClass === 'root' && !u.famousOnly) || res.unions[0];
        const initialExpanded = new Set<string>();
        if (root) {
          const walk = (id: string, depth: number) => {
            if (depth >= 2) return;
            initialExpanded.add(id);
            const u = map.get(id);
            if (u?.fatherUnionId && map.has(u.fatherUnionId)) walk(u.fatherUnionId, depth + 1);
            if (u?.motherUnionId && map.has(u.motherUnionId)) walk(u.motherUnionId, depth + 1);
          };
          walk(root.id, 0);
          setFocusTargetId(root.id);
        }
        setExpandedIds(initialExpanded);
        setExpandedBranches(new Set());
        setHighlightedUnionId(null);

        // Spec 1.2-views §9: "Show in tree" deep-link focus (handles direct-line & attached spouse cards)
        if (focusPersonSlug) {
          const match = res.unions.find(
            (u) => u.partnerAId === focusPersonSlug || u.partnerBId === focusPersonSlug,
          );
          if (match) {
            setExpandedIds(new Set(res.unions.map((u) => u.id)));
            setHighlightedUnionId(match.id);
            setFocusTargetId(match.id);
          }
        }
      })
      .finally(() => setLoading(false));
  }, [side, focusPersonSlug]);

  const byId = useMemo(() => new Map(unions.map((u) => [u.id, u])), [unions]);
  const rootUnion = useMemo(
    () => unions.find((u) => u.branchClass === 'root' && !u.famousOnly) || unions[0] || null,
    [unions],
  );

  // Compute known ancestor counts (separating known ancestors from unknown placeholders!)
  const graphMeta = useMemo(() => {
    const knownAncestorCount = new Map<string, number>();
    const totalAncestorCount = new Map<string, number>();
    const reachable = new Set<string>();
    const childOf = new Map<string, string>();

    const countAncestors = (id: string, seen = new Set<string>()): { known: number; total: number } => {
      if (totalAncestorCount.has(id)) {
        return { known: knownAncestorCount.get(id) || 0, total: totalAncestorCount.get(id) || 0 };
      }
      if (seen.has(id)) return { known: 0, total: 0 };
      seen.add(id);
      const u = byId.get(id);
      if (!u) return { known: 0, total: 0 };
      let known = 0;
      let total = 0;
      for (const pid of [u.fatherUnionId, u.motherUnionId]) {
        if (pid && byId.has(pid)) {
          const parent = byId.get(pid)!;
          const sub = countAncestors(pid, seen);
          total += 1 + sub.total;
          known += (parent.unknownLabel ? 0 : 1) + sub.known;
        }
      }
      knownAncestorCount.set(id, known);
      totalAncestorCount.set(id, total);
      return { known, total };
    };

    if (rootUnion) {
      const walk = (id: string) => {
        if (reachable.has(id)) return;
        reachable.add(id);
        countAncestors(id);
        const u = byId.get(id);
        if (!u) return;
        for (const pid of [u.fatherUnionId, u.motherUnionId]) {
          if (pid && byId.has(pid)) {
            childOf.set(pid, id);
            walk(pid);
          }
        }
      };
      walk(rootUnion.id);
    }

    const collateral = unions.filter((u) => !reachable.has(u.id));
    const attachedMap = attachCollateralUnions(collateral, reachable, byId, people);
    const hostOfCollateral = new Map<string, string>();
    for (const [hostId, list] of attachedMap.entries()) {
      for (const b of list) hostOfCollateral.set(b.union.id, hostId);
    }

    return { knownAncestorCount, totalAncestorCount, reachable, childOf, attachedMap, hostOfCollateral };
  }, [byId, rootUnion, unions, people]);

  // Compute which specific person(s) in the next generation down are the child of the currently hovered parent card
  const highlightedChildPersonIds = useMemo(() => {
    const set = new Set<string>();
    if (!hoveredUnionId) return set;
    const hovered = byId.get(hoveredUnionId);
    if (!hovered) return set;

    // 1. Direct child recorded on the hovered union (e.g. parent-union -> child-a, parent-union-b -> child-b)
    if (hovered.directChildId) {
      set.add(hovered.directChildId);
    } else {
      // 2. Fallback ONLY when directChildId is absent: infer via child union's fatherUnionId / motherUnionId slot
      const childUnionId = graphMeta.childOf.get(hoveredUnionId);
      if (childUnionId) {
        const cu = byId.get(childUnionId);
        if (cu) {
          if (cu.fatherUnionId === hoveredUnionId && cu.partnerAId) set.add(cu.partnerAId);
          if (cu.motherUnionId === hoveredUnionId && cu.partnerBId) set.add(cu.partnerBId);
        }
      }
    }

    // 3. Also highlight the child partner inside any expanded sibling/child branch attached to this parent union
    const branches = graphMeta.attachedMap.get(hoveredUnionId) || [];
    for (const b of branches) {
      if (b.placement !== 'child-gen') continue;
      const bpA = b.union.partnerAId ? people[b.union.partnerAId] : null;
      const bpB = b.union.partnerBId ? people[b.union.partnerBId] : null;
      // Match partner whose name appears in hovered.childrenText
      const childTextLower = (hovered.childrenText || '').toLowerCase();
      if (bpA && childTextLower.includes(bpA.displayName.split(/\s+/)[0].toLowerCase())) set.add(bpA.id);
      if (bpB && childTextLower.includes(bpB.displayName.split(/\s+/)[0].toLowerCase())) set.add(bpB.id);
    }

    return set;
  }, [hoveredUnionId, byId, graphMeta.childOf, graphMeta.attachedMap, people]);

  const activePathIds = useMemo(() => {
    const target = hoveredUnionId || highlightedUnionId;
    const set = new Set<string>();
    if (!target) return set;
    let curr: string | null = target;
    if (graphMeta.hostOfCollateral.has(curr)) {
      set.add(curr);
      curr = graphMeta.hostOfCollateral.get(curr)!;
    }
    while (curr) {
      set.add(curr);
      curr = graphMeta.childOf.get(curr) || null;
    }
    return set;
  }, [hoveredUnionId, highlightedUnionId, graphMeta.childOf, graphMeta.hostOfCollateral]);

  // Left-to-Right collision-free subtree layout
  const layout = useMemo(() => {
    const CARD_W = 304;
    const CARD_H = 166;
    const COL_GAP = 78;
    const ROW_GAP = 30;
    const PAD_X = 32;
    const PAD_Y = 24;

    interface PositionedNode {
      union: TreeUnion;
      depth: number;
      x: number;
      y: number;
      height: number;
      hasParents: boolean;
      hiddenKnownAncestors: number;
      hiddenTotalAncestors: number;
      attachedBranches: AttachedBranch[];
      isCollateral?: boolean;
      relationLabel?: string;
    }

    const nodes: PositionedNode[] = [];
    const edges: Array<{
      fromId: string;
      toId: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      dashed?: boolean;
    }> = [];
    const nodePos = new Map<string, { x: number; y: number }>();
    let maxDepth = 0;

    if (!rootUnion) {
      return { nodes, edges, nodePos, width: 800, height: 320, maxDepth: 0, CARD_W, CARD_H, COL_GAP, PAD_X };
    }

    const getVisibleParents = (u: TreeUnion): TreeUnion[] => {
      if (!expandedIds.has(u.id)) return [];
      return [u.fatherUnionId, u.motherUnionId]
        .filter((pid): pid is string => Boolean(pid && byId.has(pid)))
        .map((pid) => byId.get(pid)!);
    };

    const getExpandedBranches = (u: TreeUnion): AttachedBranch[] => {
      const all = graphMeta.attachedMap.get(u.id) || [];
      if (expandedBranches.has(u.id)) return all;
      return all.filter((b) => b.alwaysVisible);
    };

    const ownBlockHeight = (u: TreeUnion): number => {
      const branches = getExpandedBranches(u);
      if (branches.length === 0) return CARD_H;
      return CARD_H + branches.length * (CARD_H + ROW_GAP);
    };

    const subtreeHeight = new Map<string, number>();
    const measure = (u: TreeUnion): number => {
      const selfH = ownBlockHeight(u);
      const parents = getVisibleParents(u);
      if (parents.length === 0) {
        subtreeHeight.set(u.id, selfH);
        return selfH;
      }
      const parentsTotal = parents.reduce((acc, p) => acc + measure(p), 0) + (parents.length - 1) * ROW_GAP;
      const h = Math.max(selfH, parentsTotal);
      subtreeHeight.set(u.id, h);
      return h;
    };

    measure(rootUnion);

    const pendingEdges: Array<{
      fromId: string;
      toId: string;
      kind: 'parent-child' | 'same-gen' | 'attached-spouse';
    }> = [];

    const place = (u: TreeUnion, depth: number, topY: number) => {
      maxDepth = Math.max(maxDepth, depth);
      const h = subtreeHeight.get(u.id) || CARD_H;
      const selfH = ownBlockHeight(u);
      const x = PAD_X + depth * (CARD_W + COL_GAP);
      const y = topY + (h - selfH) / 2;

      const allParents = [u.fatherUnionId, u.motherUnionId].filter((pid): pid is string => Boolean(pid && byId.has(pid)));
      const hasParents = allParents.length > 0;
      const hiddenKnownAncestors = expandedIds.has(u.id) ? 0 : graphMeta.knownAncestorCount.get(u.id) || 0;
      const hiddenTotalAncestors = expandedIds.has(u.id) ? 0 : graphMeta.totalAncestorCount.get(u.id) || 0;
      const allBranches = graphMeta.attachedMap.get(u.id) || [];
      const toggleableBranches = allBranches.filter((b) => !b.alwaysVisible);

      nodes.push({
        union: u,
        depth,
        x,
        y,
        height: CARD_H,
        hasParents,
        hiddenKnownAncestors,
        hiddenTotalAncestors,
        attachedBranches: toggleableBranches,
      });

      const visBranches = getExpandedBranches(u);
      visBranches.forEach((b, idx) => {
        const targetDepth = b.placement === 'child-gen' && depth > 0 ? depth - 1 : depth;
        const bx = PAD_X + targetDepth * (CARD_W + COL_GAP);
        const by = y + (idx + 1) * (CARD_H + ROW_GAP);
        nodes.push({
          union: b.union,
          depth: targetDepth,
          x: bx,
          y: by,
          height: CARD_H,
          hasParents: false,
          hiddenKnownAncestors: 0,
          hiddenTotalAncestors: 0,
          attachedBranches: [],
          isCollateral: true,
          relationLabel: b.isAttachedSpouse ? '&' : b.relationLabel,
        });
        if (b.placement === 'child-gen' && depth > 0) {
          pendingEdges.push({ fromId: b.union.id, toId: u.id, kind: 'parent-child' });
        } else if (b.isAttachedSpouse) {
          pendingEdges.push({ fromId: u.id, toId: b.union.id, kind: 'attached-spouse' });
        } else {
          pendingEdges.push({ fromId: u.id, toId: b.union.id, kind: 'same-gen' });
        }
      });

      const visibleParents = getVisibleParents(u);
      if (visibleParents.length > 0) {
        const parentsTotal =
          visibleParents.reduce((acc, p) => acc + (subtreeHeight.get(p.id) || CARD_H), 0) +
          (visibleParents.length - 1) * ROW_GAP;
        let cursorY = topY + (h - parentsTotal) / 2;
        for (const p of visibleParents) {
          const ph = subtreeHeight.get(p.id) || CARD_H;
          place(p, depth + 1, cursorY);
          pendingEdges.push({ fromId: u.id, toId: p.id, kind: 'parent-child' });
          cursorY += ph + ROW_GAP;
        }
      }
    };

    place(rootUnion, 0, PAD_Y);

    // Per-column collision resolver: guarantees ZERO overlapping cards in every column
    const nodesByCol = new Map<number, PositionedNode[]>();
    for (const n of nodes) {
      const list = nodesByCol.get(n.depth) || [];
      list.push(n);
      nodesByCol.set(n.depth, list);
    }
    let maxBottomY = PAD_Y + CARD_H;
    for (const colNodes of nodesByCol.values()) {
      colNodes.sort((a, b) => a.y - b.y || (a.isCollateral ? 1 : 0) - (b.isCollateral ? 1 : 0));
      for (let i = 1; i < colNodes.length; i++) {
        const minAllowedY = colNodes[i - 1].y + colNodes[i - 1].height + ROW_GAP;
        if (colNodes[i].y < minAllowedY) {
          colNodes[i].y = minAllowedY;
        }
      }
      for (const n of colNodes) {
        nodePos.set(n.union.id, { x: n.x, y: n.y });
        maxBottomY = Math.max(maxBottomY, n.y + n.height);
      }
    }

    for (const pe of pendingEdges) {
      const fromPos = nodePos.get(pe.fromId);
      const toPos = nodePos.get(pe.toId);
      if (!fromPos || !toPos) continue;
      if (pe.kind === 'parent-child') {
        edges.push({
          fromId: pe.fromId,
          toId: pe.toId,
          x1: fromPos.x + CARD_W,
          y1: fromPos.y + CARD_H / 2,
          x2: toPos.x,
          y2: toPos.y + CARD_H / 2,
          dashed: false,
        });
      } else if (pe.kind === 'attached-spouse') {
        edges.push({
          fromId: pe.fromId,
          toId: pe.toId,
          x1: fromPos.x + 20,
          y1: fromPos.y + CARD_H,
          x2: toPos.x + 20,
          y2: toPos.y,
          dashed: false,
        });
      } else {
        edges.push({
          fromId: pe.fromId,
          toId: pe.toId,
          x1: fromPos.x + 18,
          y1: fromPos.y + CARD_H,
          x2: toPos.x + 18,
          y2: toPos.y,
          dashed: true,
        });
      }
    }

    const width = PAD_X * 2 + (maxDepth + 1) * CARD_W + maxDepth * COL_GAP + 60;
    const height = Math.max(380, maxBottomY + PAD_Y + 24);
    return { nodes, edges, nodePos, width, height, maxDepth, CARD_W, CARD_H, COL_GAP, PAD_X };
  }, [rootUnion, expandedIds, expandedBranches, byId, graphMeta.knownAncestorCount, graphMeta.totalAncestorCount, graphMeta.attachedMap]);

  // Smoothly pan the canvas to bring a target node (expanded parent or jump-to-relative) right into view!
  useEffect(() => {
    if (!focusTargetId || viewMode !== 'canvas') return;
    const el = scrollRef.current;
    const pos = layout.nodePos.get(focusTargetId);
    if (!el || !pos) return;
    const targetX = pos.x * zoom + (layout.CARD_W * zoom) / 2 - el.clientWidth / 2;
    const targetY = pos.y * zoom + (layout.CARD_H * zoom) / 2 - el.clientHeight / 2;
    el.scrollTo({
      left: Math.max(0, targetX),
      top: Math.max(0, targetY),
      behavior: 'smooth',
    });
    setFocusTargetId(null);
  }, [focusTargetId, layout, zoom, viewMode]);

  function fitToView() {
    const el = scrollRef.current;
    if (!el || layout.width <= 0) return;
    const fitW = (el.clientWidth - 24) / layout.width;
    const fitH = (el.clientHeight - 48) / layout.height;
    const nextZoom = Math.max(0.38, Math.min(1.0, Number(Math.min(fitW, fitH).toFixed(2))));
    setZoom(nextZoom);
    el.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
  }

  function toggleAncestors(unionId: string) {
    const willExpand = !expandedIds.has(unionId);
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(unionId)) next.delete(unionId);
      else next.add(unionId);
      return next;
    });
    if (willExpand) {
      const u = byId.get(unionId);
      const firstParent = u?.fatherUnionId || u?.motherUnionId;
      if (firstParent) setFocusTargetId(firstParent);
    }
  }

  function toggleBranches(unionId: string) {
    const willExpand = !expandedBranches.has(unionId);
    setExpandedBranches((prev) => {
      const next = new Set(prev);
      if (next.has(unionId)) next.delete(unionId);
      else next.add(unionId);
      return next;
    });
    if (willExpand) {
      const firstBranch = graphMeta.attachedMap.get(unionId)?.[0]?.union.id;
      if (firstBranch) setFocusTargetId(firstBranch);
    }
  }

  function expandAll() {
    setExpandedIds(new Set(unions.map((u) => u.id)));
    setExpandedBranches(new Set(graphMeta.attachedMap.keys()));
    setTimeout(() => {
      const el = scrollRef.current;
      if (el) el.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
    }, 50);
  }

  function resetToThreeGens() {
    if (!rootUnion) return;
    const next = new Set<string>();
    const walk = (id: string, depth: number) => {
      if (depth >= 2) return;
      next.add(id);
      const u = byId.get(id);
      if (u?.fatherUnionId && byId.has(u.fatherUnionId)) walk(u.fatherUnionId, depth + 1);
      if (u?.motherUnionId && byId.has(u.motherUnionId)) walk(u.motherUnionId, depth + 1);
    };
    walk(rootUnion.id, 0);
    setExpandedIds(next);
    setExpandedBranches(new Set());
    setHighlightedUnionId(null);
    setZoom(0.95);
    setFocusTargetId(rootUnion.id);
  }

  const jumpMatches = useMemo(() => {
    const q = jumpQuery.trim().toLowerCase();
    if (!q) return [];
    const seenPersonIds = new Set<string>();
    const results: Array<{ person: TreePerson; unionId: string }> = [];
    // Prefer primary/non-attached unions first so each person appears only once in Jump-to
    const orderedUnions = [...unions].sort((a, b) => {
      const aAtt = a.layout?.role === 'attached' ? 1 : 0;
      const bAtt = b.layout?.role === 'attached' ? 1 : 0;
      return aAtt - bAtt;
    });
    for (const u of orderedUnions) {
      for (const pid of [u.partnerAId, u.partnerBId]) {
        if (!pid || seenPersonIds.has(pid)) continue;
        const p = people[pid];
        if (p && p.displayName.toLowerCase().includes(q)) {
          seenPersonIds.add(pid);
          results.push({ person: p, unionId: u.id });
        }
      }
    }
    return results.slice(0, 8);
  }, [jumpQuery, unions, people]);

  function jumpToUnion(unionId: string) {
    setJumpQuery('');
    const hostId = graphMeta.hostOfCollateral.get(unionId);
    const pathStart = hostId || unionId;

    if (hostId) {
      setExpandedBranches((prev) => new Set(prev).add(hostId));
    }

    setExpandedIds((prev) => {
      const next = new Set(prev);
      let curr: string | undefined = graphMeta.childOf.get(pathStart);
      while (curr) {
        next.add(curr);
        curr = graphMeta.childOf.get(curr);
      }
      return next;
    });
    setHighlightedUnionId(unionId);
    setFocusTargetId(unionId);
  }

  function onMouseDown(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest('button')) return;
    const el = scrollRef.current;
    if (!el) return;
    dragState.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
  }
  function onMouseMove(e: React.MouseEvent) {
    if (!dragState.current.active || !scrollRef.current) return;
    scrollRef.current.scrollLeft = dragState.current.scrollLeft - (e.clientX - dragState.current.startX);
    scrollRef.current.scrollTop = dragState.current.scrollTop - (e.clientY - dragState.current.startY);
  }
  function onMouseUp() {
    dragState.current.active = false;
  }

  function renderOutlineNode(u: TreeUnion, depth: number) {
    const pA = u.partnerAId ? people[u.partnerAId] : null;
    const pB = u.partnerBId ? people[u.partnerBId] : null;
    const parents = [u.fatherUnionId, u.motherUnionId]
      .filter((pid): pid is string => Boolean(pid && byId.has(pid)))
      .map((pid) => byId.get(pid)!);
    const branches = graphMeta.attachedMap.get(u.id) || [];
    const isExpanded = expandedIds.has(u.id);
    const isBranchesOpen = expandedBranches.has(u.id);
    const hiddenKnown = isExpanded ? 0 : graphMeta.knownAncestorCount.get(u.id) || 0;
    const ink = getBranchInk(u);

    return (
      <div key={u.id} className="space-y-2">
        <div
          className="card-surface flex flex-wrap items-center justify-between gap-3 p-3.5 transition-[transform,opacity,background-color,border-color,box-shadow,width]"
          style={{
            borderLeftWidth: 4,
            borderLeftColor: ink,
            borderStyle: u.unknownLabel ? 'dashed' : 'solid',
          }}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {parents.length > 0 ? (
              <button
                type="button"
                onClick={() => toggleAncestors(u.id)}
                className="mt-0.5 flex h-6 w-6 min-h-0 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface-alt)] text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                aria-label={isExpanded ? 'Collapse ancestors' : 'Expand ancestors'}
              >
                {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </button>
            ) : (
              <span className="w-6 shrink-0" />
            )}

            <div className="min-w-0 space-y-0.5">
              <div className="text-[10px] font-semibold uppercase tracking-widest text-[var(--dim)]">
                {GEN_LABELS[depth] || `Generation ${depth + 1}`}
              </div>
              {u.unknownLabel ? (
                <div className="font-editorial text-sm italic text-[var(--dim)]">{u.unknownLabel}</div>
              ) : (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-editorial text-base font-semibold">
                  {pA && (
                    <button
                      type="button"
                      onClick={() => onOpenPerson(pA.id)}
                      className="min-h-0 py-0 hover:text-[var(--accent)] underline decoration-[var(--border)] underline-offset-2 cursor-pointer"
                    >
                      {pA.displayName}
                    </button>
                  )}
                  {pA && pB && <span className="text-xs font-normal text-[var(--dim)]">&amp;</span>}
                  {pB && (
                    <button
                      type="button"
                      onClick={() => onOpenPerson(pB.id)}
                      className="min-h-0 py-0 hover:text-[var(--accent)] underline decoration-[var(--border)] underline-offset-2 cursor-pointer"
                    >
                      {pB.displayName}
                    </button>
                  )}
                </div>
              )}
              {u.marriageLine && <div className="text-xs text-[var(--dim)]">{u.marriageLine}</div>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {branches.length > 0 && (
              <button
                type="button"
                onClick={() => toggleBranches(u.id)}
                className="min-h-0 rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] cursor-pointer"
              >
                {isBranchesOpen ? '−' : '+'} {branches.length} related branch{branches.length === 1 ? '' : 'es'}
              </button>
            )}
            {parents.length > 0 && !isExpanded && (
              <button
                type="button"
                onClick={() => toggleAncestors(u.id)}
                className={`min-h-0 rounded-full border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  hiddenKnown > 0
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                    : 'border-[var(--border)] bg-[var(--surface-alt)] text-[var(--dim)]'
                }`}
              >
                {hiddenKnown > 0 ? `+ ${hiddenKnown} ancestor${hiddenKnown === 1 ? '' : 's'}` : '? open threads'}
              </button>
            )}
          </div>
        </div>

        {isBranchesOpen && branches.length > 0 && (
          <div className="ml-5 sm:ml-7 pl-3.5 border-l-2 border-dashed border-[var(--border)] space-y-2">
            {branches.map(({ union: bu, relationLabel }) => {
              const bpA = bu.partnerAId ? people[bu.partnerAId] : null;
              const bpB = bu.partnerBId ? people[bu.partnerBId] : null;
              return (
                <div key={bu.id} className="panel-recessed p-3 space-y-0.5">
                  <div className="text-[10px] font-semibold uppercase tracking-widest text-[var(--accent)]">
                    {relationLabel}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 font-editorial text-sm font-semibold">
                    {bpA && (
                      <button type="button" onClick={() => onOpenPerson(bpA.id)} className="min-h-0 py-0 hover:text-[var(--accent)] underline cursor-pointer">
                        {bpA.displayName}
                      </button>
                    )}
                    {bpA && bpB && <span className="text-xs font-normal text-[var(--dim)]">&amp;</span>}
                    {bpB && (
                      <button type="button" onClick={() => onOpenPerson(bpB.id)} className="min-h-0 py-0 hover:text-[var(--accent)] underline cursor-pointer">
                        {bpB.displayName}
                      </button>
                    )}
                  </div>
                  {bu.marriageLine && <div className="text-xs text-[var(--dim)]">{bu.marriageLine}</div>}
                </div>
              );
            })}
          </div>
        )}

        {isExpanded && parents.length > 0 && (
          <div className="ml-5 sm:ml-7 pl-3.5 border-l-2 border-[var(--border)] space-y-2">
            {parents.map((p) => renderOutlineNode(p, depth + 1))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Controls Bar */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="font-editorial text-2xl font-bold">Family Trees</h1>
            <p className="text-sm text-[var(--dim)]">
              {viewMode === 'canvas'
                ? 'Click + on the top-right of a card to expand older ancestors, or + on the bottom-left to expand sibling & child branches. Drag to pan.'
                : 'Use the arrows to expand or collapse generations, or click any name to open their full archival profile.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-1">
              {(
                [
                  ['both', 'Both sides'],
                  ['line_a', "Line A"],
                  ['line_b', "Line B"],
                ] as const
              ).map(([s, label]) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSide(s)}
                  className={`whitespace-nowrap rounded-full px-3.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                    side === s ? 'bg-[var(--accent)] text-white' : 'text-[var(--dim)] hover:text-[var(--text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="card-surface p-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--dim)]" />
              <input
                type="text"
                value={jumpQuery}
                onChange={(e) => setJumpQuery(e.target.value)}
                placeholder="Jump to a relative…"
                className="w-44 sm:w-56 rounded-lg border border-[var(--border)] bg-[var(--bg)] pl-8 pr-2.5 py-1 text-xs outline-none focus:border-[var(--accent)]"
              />
              {jumpMatches.length > 0 && (
                <div className="absolute left-0 top-full mt-1 z-30 w-64 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl divide-y divide-[var(--border)] overflow-hidden">
                  {jumpMatches.map(({ person, unionId }) => (
                    <button
                      key={`${unionId}-${person.id}`}
                      type="button"
                      onClick={() => jumpToUnion(unionId)}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-[var(--surface-alt)] cursor-pointer"
                    >
                      <span className="font-medium truncate">{person.displayName}</span>
                      <span className="text-[10px] text-[var(--dim)]">{yearOf(person.birthDate)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={expandAll}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs font-medium hover:border-[var(--accent)] cursor-pointer"
            >
              <Maximize2 className="h-3 w-3" /> Expand all
            </button>
            <button
              type="button"
              onClick={resetToThreeGens}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs font-medium hover:border-[var(--accent)] cursor-pointer"
            >
              <Minimize2 className="h-3 w-3" /> Reset (3 gens)
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg)] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('canvas')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  viewMode === 'canvas' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--dim)]'
                }`}
              >
                <GitBranch className="h-3.5 w-3.5" /> Pedigree
              </button>
              <button
                type="button"
                onClick={() => setViewMode('outline')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  viewMode === 'outline' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--dim)]'
                }`}
              >
                <ListTree className="h-3.5 w-3.5" /> Outline
              </button>
            </div>

            {viewMode === 'canvas' && (
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.38, Number((z - 0.1).toFixed(2))))}
                  className="p-1 text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                  aria-label="Zoom out"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="w-10 text-center text-[11px] tabular-nums text-[var(--dim)]">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
                  className="p-1 text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={fitToView}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                  title="Fit expanded tree to screen"
                >
                  <Scan className="h-3 w-3" /> Fit
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(0.95)}
                  className="p-1 text-[var(--dim)] hover:text-[var(--text)] cursor-pointer"
                  aria-label="Reset zoom"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {showTreeTip && viewMode === 'canvas' && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-2 text-xs text-[var(--dim)]">
          <span>
            <strong className="text-[var(--text)]">Tip:</strong> Click any name to open photos &amp; biography · Hover a parent card to highlight their children · Click <strong>+</strong> to expand older generations · Drag anywhere to pan.
          </span>
          <button
            type="button"
            onClick={() => {
              setShowTreeTip(false);
              try {
                window.localStorage.setItem('familytree_hide_tree_tip', '1');
              } catch {
                // ignore
              }
            }}
            className="shrink-0 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
          >
            Got it
          </button>
        </div>
      )}

      {/* Main Tree View */}
      {loading ? (
        <div className="card-surface py-20 text-center font-editorial text-[var(--dim)]">Loading family tree…</div>
      ) : !rootUnion ? (
        <div className="card-surface py-20 text-center font-editorial text-[var(--dim)]">No tree records loaded yet.</div>
      ) : viewMode === 'outline' ? (
        <div className="space-y-3">{renderOutlineNode(rootUnion, 0)}</div>
      ) : (
        <div
          ref={scrollRef}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={onMouseUp}
          onMouseLeave={onMouseUp}
          className="card-surface relative overflow-auto max-h-[75vh] cursor-grab active:cursor-grabbing select-none bg-[var(--bg)]/50"
        >
          {/* Sticky Generation Column Header Bar (always stays visible on vertical scroll!) */}
          <div
            style={{ width: layout.width * zoom }}
            className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-sm h-9"
          >
            <div
              style={{
                width: layout.width,
                transform: `scale(${zoom})`,
                transformOrigin: '0 0',
                position: 'relative',
                height: 36,
              }}
            >
              {Array.from({ length: layout.maxDepth + 1 }).map((_, depth) => (
                <div
                  key={depth}
                  style={{
                    position: 'absolute',
                    left: layout.PAD_X + depth * (layout.CARD_W + layout.COL_GAP),
                    top: 9,
                    width: layout.CARD_W,
                  }}
                  className="text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)]"
                >
                  {GEN_LABELS[depth] || `Generation ${depth + 1}`}
                </div>
              ))}
            </div>
          </div>

          <div
            style={{
              width: layout.width * zoom,
              height: layout.height * zoom,
              position: 'relative',
            }}
          >
            <div
              style={{
                width: layout.width,
                height: layout.height,
                transform: `scale(${zoom})`,
                transformOrigin: '0 0',
                position: 'relative',
              }}
            >
              {/* Smooth Non-Crossing SVG Connector Layer */}
              <svg width={layout.width} height={layout.height} className="pointer-events-none absolute inset-0">
                {layout.edges.map((e) => {
                  const inPath = activePathIds.has(e.fromId) && activePathIds.has(e.toId);
                  if (e.dashed) {
                    return (
                      <path
                        key={`${e.fromId}-${e.toId}`}
                        d={`M ${e.x1} ${e.y1} L ${e.x1} ${e.y2} L ${e.x2} ${e.y2}`}
                        fill="none"
                        stroke={inPath ? 'var(--accent)' : 'var(--dim)'}
                        strokeOpacity={inPath ? 0.9 : 0.5}
                        strokeWidth={1.6}
                        strokeDasharray="4 4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    );
                  }
                  const midX = (e.x1 + e.x2) / 2;
                  return (
                    <path
                      key={`${e.fromId}-${e.toId}`}
                      d={`M ${e.x1} ${e.y1} C ${midX} ${e.y1}, ${midX} ${e.y2}, ${e.x2} ${e.y2}`}
                      fill="none"
                      stroke={inPath ? 'var(--accent)' : 'var(--dim)'}
                      strokeOpacity={inPath ? 0.95 : 0.42}
                      strokeWidth={inPath ? 2.4 : 1.6}
                      strokeLinecap="round"
                    />
                  );
                })}
              </svg>

              {/* Modern Editorial HTML Couple Cards */}
              {layout.nodes.map(
                ({
                  union: u,
                  x,
                  y,
                  height,
                  hasParents,
                  hiddenKnownAncestors,
                  attachedBranches,
                  isCollateral,
                  relationLabel,
                }) => {
                  const pA = u.partnerAId ? people[u.partnerAId] : null;
                  const pB = u.partnerBId ? people[u.partnerBId] : null;
                  const ink = getBranchInk(u);
                  const isExpanded = expandedIds.has(u.id);
                  const isBranchesOpen = expandedBranches.has(u.id);
                  const isHighlighted = highlightedUnionId === u.id;
                  const inPath = activePathIds.has(u.id);

                  return (
                    <div
                      key={u.id}
                      onMouseEnter={() => setHoveredUnionId(u.id)}
                      onMouseLeave={() => setHoveredUnionId(null)}
                      style={{
                        position: 'absolute',
                        left: x,
                        top: y,
                        width: layout.CARD_W,
                        height,
                        borderLeftWidth: 4,
                        borderLeftColor: ink,
                        borderStyle: u.unknownLabel ? 'dashed' : 'solid',
                      }}
                      className={`rounded-xl border bg-[var(--surface)] pl-4 pr-4 py-2.5 flex flex-col justify-between transition-shadow ${
                        isHighlighted
                          ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/35 shadow-lg'
                          : inPath
                            ? 'border-[var(--accent)]/60 shadow-md'
                            : 'border-[var(--border)] shadow-xs hover:shadow-md'
                      }`}
                    >
                      {u.unknownLabel ? (
                        <div className="flex items-center gap-2.5 my-auto py-2">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-xs font-bold text-[var(--dim)] border border-[var(--border)]">
                            ?
                          </span>
                          <div className="min-w-0">
                            <div className="font-editorial text-sm italic text-[var(--text)] leading-snug">
                              {u.unknownLabel}
                            </div>
                            <div className="text-[11px] text-[var(--dim)]">Open research thread</div>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {isCollateral && relationLabel && (
                            <div className="text-[9.5px] font-bold uppercase tracking-widest text-[var(--accent)]">
                              {relationLabel}
                            </div>
                          )}
                          {[pA, pB].filter((p): p is TreePerson => Boolean(p)).map((p, idx) => {
                            const dot = TIER_DOT[p.confidence] || TIER_DOT.unknown;
                            const life = lifespanText(p);
                            const isChildMatch = highlightedChildPersonIds.has(p.id);
                            const partnerIsChildMatch =
                              (pA && highlightedChildPersonIds.has(pA.id)) ||
                              (pB && highlightedChildPersonIds.has(pB.id));
                            const isDimmedSpouse = Boolean(partnerIsChildMatch && !isChildMatch);

                            return (
                              <div
                                key={p.id}
                                className={`transition-[transform,opacity,background-color,border-color,box-shadow,width] rounded-lg ${
                                  idx === 1 ? 'border-t border-[var(--border)]/70 pt-1.5' : ''
                                } ${
                                  isChildMatch
                                    ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]/50 px-2 py-1 -mx-2'
                                    : isDimmedSpouse
                                      ? 'opacity-45'
                                      : ''
                                }`}
                              >
                                <div className="flex items-start justify-between gap-1.5">
                                  <div className="flex items-start gap-1.5 min-w-0">
                                    <span
                                      className="mt-1.5 h-2 w-2 rounded-full shrink-0"
                                      style={{ backgroundColor: isChildMatch ? 'var(--accent)' : dot.color }}
                                      title={dot.label}
                                    />
                                    <button
                                      type="button"
                                      onMouseDown={(e) => e.stopPropagation()}
                                      onClick={() => onOpenPerson(p.id)}
                                      className={`min-h-0 py-0 text-left font-editorial text-[13.5px] font-semibold leading-snug underline decoration-transparent hover:decoration-[var(--accent)] underline-offset-2 transition-colors cursor-pointer line-clamp-2 ${
                                        isChildMatch
                                          ? 'text-[var(--accent)]'
                                          : 'text-[var(--text)] hover:text-[var(--accent)]'
                                      }`}
                                      title={`Open profile for ${p.displayName}`}
                                    >
                                      {p.displayName}
                                    </button>
                                  </div>
                                  {isChildMatch && (
                                    <span className="shrink-0 rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
                                      Child
                                    </span>
                                  )}
                                </div>
                                {(life || p.birthPlace) && (
                                  <div className="pl-3.5 text-[11px] text-[var(--dim)] truncate">
                                    {life}
                                    {life && p.birthPlace ? ' · ' : ''}
                                    {p.birthPlace || ''}
                                  </div>
                                )}
                              </div>
                            );
                          })}

                          {(u.marriageLine || u.childrenText) && (
                            <div className="border-t border-dashed border-[var(--border)] pt-1 text-[10.5px] text-[var(--dim)] truncate" title={u.marriageLine || u.childrenText}>
                              {u.marriageLine || `Children: ${u.childrenText}`}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Top-right +/- pill for ANCESTORS (muted '?' if only unknown placeholders sit behind it) */}
                      {hasParents && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={() => toggleAncestors(u.id)}
                          title={
                            isExpanded
                              ? 'Collapse ancestor branch'
                              : hiddenKnownAncestors > 0
                                ? `Expand ${hiddenKnownAncestors} known ancestor union(s)`
                                : 'Expand open research threads'
                          }
                          className={`absolute -right-3 -top-2.5 z-10 inline-flex min-h-0 h-6 items-center justify-center rounded-full border px-2 text-[11px] font-bold shadow-sm transition-colors cursor-pointer ${
                            isExpanded
                              ? 'border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                              : hiddenKnownAncestors > 0
                                ? 'border-[var(--accent)] bg-[var(--accent)] text-white hover:opacity-90'
                                : 'border-[var(--border)] bg-[var(--surface-alt)] text-[var(--dim)] hover:border-[var(--accent)]'
                          }`}
                        >
                          {isExpanded ? '−' : hiddenKnownAncestors > 0 ? `+${hiddenKnownAncestors}` : '?'}
                        </button>
                      )}

                      {/* Bottom-left +/- pill for CHILD / SIBLING branches */}
                      {attachedBranches.length > 0 && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={() => toggleBranches(u.id)}
                          title={
                            isBranchesOpen
                              ? 'Collapse child / sibling branches'
                              : `Show ${attachedBranches.length} child / sibling branch(es)`
                          }
                          className={`absolute -left-2.5 -bottom-2.5 z-10 inline-flex min-h-0 h-5.5 items-center justify-center rounded-full border px-2 text-[10.5px] font-bold shadow-sm transition-colors cursor-pointer ${
                            isBranchesOpen
                              ? 'border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                              : 'border-[var(--text)] bg-[var(--text)] text-[var(--bg)] hover:opacity-90'
                          }`}
                        >
                          {isBranchesOpen ? '−' : `+${attachedBranches.length}`}
                        </button>
                      )}
                    </div>
                  );
                },
              )}
            </div>
          </div>
        </div>
      )}

      {/* Compact Legend */}
      <div className="card-surface px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)]">Confidence Tiers</span>
        <div className="flex flex-wrap gap-4">
          <ConfidenceTag tier="verified" />
          <ConfidenceTag tier="family" />
          <ConfidenceTag tier="open" />
          <ConfidenceTag tier="unknown" />
        </div>
      </div>
    </div>
  );
}
