import {TrashButton} from '../../shared/TrashButton';
import {useEffect, useRef, useState, type DragEvent, type KeyboardEvent} from 'react';
import {bounds, pathData} from '../../cutcharm/src/geometry';
import {finishes, isPlaceholder, positionParent, descendants, type Part, type Project} from './model';
import {moveScenePart, type TreeDestination} from './sceneParts';
import {t} from './i18n';

interface Props {
  project: Project;
  onMove: (id: string, to: TreeDestination) => void;
  selected: string;
  secondary?: string;
  onSecondary?: (part: Part) => void;
  scope: string | null;
  onSelect: (part: Part) => void;
  hidden: Set<string>;
  isolated: string | null;
  linkedMembers: Map<string, string>;
  onToggleVisibility: (part: Part) => void;
  deletionBlock: (part: Part) => string | undefined;
  onDelete: (part: Part) => void;
  onOpen: (id: string) => void;
}

export function PartsTree({
  project,
  onMove,
  selected,
  secondary,
  onSecondary,
  scope,
  onSelect,
  onOpen,
  hidden,
  isolated,
  linkedMembers,
  onToggleVisibility,
  deletionBlock,
  onDelete,
}: Props) {
  const {parts} = project;
  const hierarchy = project.joinery === 'overlap';
  const parentOf = (part?: Part) => part ? (hierarchy ? positionParent(part) : part.owner) : null;
  const [dragged, setDragged] = useState<string | null>(null);
  const [indicator, setIndicator] = useState('');
  function endDrag() {
    setDragged(null);
    setIndicator('');
  }
  function handleTarget(e: DragEvent<HTMLElement>, part?: Part) {
    if (!dragged) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - rect.top) / rect.height;
    const inside = part && (part.kind === 'assembly' || (hierarchy && part.kind === 'panel')) && y >= 0.25 && y <= 0.75;
    const after = part && !inside && y >= 0.5;
    const parent = inside ? part.id : parentOf(part);
    if (parent && (linkedMembers.has(parent) || parts.find(p => p.id === parent)?.assemblyLink)) {
      setIndicator('');
      return;
    }
    const siblings = parts.filter(p => parentOf(p) === parent && p.id !== dragged);
    const destination: TreeDestination = {
      owner: inside ? part.id : (part?.owner ?? null),
      before: !part || inside ? null : after ? (siblings[siblings.indexOf(part) + 1]?.id ?? null) : part.id,
      ...(hierarchy && {parent}),
    };
    const mode = inside ? 'inside' : after ? 'after' : 'before';
    const source = parts.find(p => p.id === dragged);
    const valid = hierarchy
      ? source && !source.layer && !source.glue && source.kind !== 'shelf' && source.protrusion === undefined &&
        (parent === null || !descendants(parts, dragged).has(parent))
      : moveScenePart(project, dragged, destination) !== project;
    if (part?.id === dragged || !valid) {
      setIndicator('');
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (e.type === 'drop') {
      if (inside) setExpanded(prev => new Set([...prev, part.id]));
      onMove(dragged, destination);
      endDrag();
    } else setIndicator(part ? part.id + ':' + mode : 'root');
  }
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [focused, setFocused] = useState(selected);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  // Reveal the editing path when selection changes elsewhere (canvas or cut sheet).
  const ancestors: string[] = [];
  let owner = parentOf(parts.find(p => p.id === selected));
  if (selected === scope) ancestors.push(selected);
  while (owner) {
    ancestors.push(owner);
    owner = parentOf(parts.find(p => p.id === owner));
  }
  const ancestry = JSON.stringify(ancestors);
  useEffect(() => {
    const ids: string[] = JSON.parse(ancestry);
    if (ids.length)
      setExpanded((prev) => (ids.every((id) => prev.has(id)) ? prev : new Set([...prev, ...ids])));
    setFocused(selected);
  }, [selected, ancestry, scope]);

  const rows: {part: Part; level: number; index: number; siblings: number}[] = [];
  function visit(parent: string | null, level: number) {
    const members = parts.filter(p => parentOf(p) === parent);
    members.forEach((part, index) => {
      rows.push({part, level, index, siblings: members.length});
      if (expanded.has(part.id)) visit(part.id, level + 1);
    });
  }
  visit(null, 1);
  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function keyDown(e: KeyboardEvent<HTMLButtonElement>, part: Part, index: number) {
    let next: string | null | undefined;
    switch (e.key) {
      case 'ArrowDown':
        next = rows[index + 1]?.part.id;
        break;
      case 'ArrowUp':
        next = rows[index - 1]?.part.id;
        break;
      case 'Home':
        next = rows[0]?.part.id;
        break;
      case 'End':
        next = rows.at(-1)?.part.id;
        break;
      case 'ArrowRight':
        if (parts.some(q => parentOf(q) === part.id)) {
          if (!expanded.has(part.id)) toggle(part.id);
          else if (parentOf(rows[index + 1]?.part) === part.id) next = rows[index + 1].part.id;
        }
        break;
      case 'ArrowLeft':
        if (expanded.has(part.id)) toggle(part.id);
        else next = parentOf(part);
        break;
      case 'Enter':
        if (part.kind !== 'assembly' && !isPlaceholder(part)) return;
        onOpen(part.id);
        break;
      default:
        return;
    }
    e.preventDefault();
    if (next) buttons.current.get(next)?.focus();
  }
  const tabStop = rows.some((r) => r.part.id === focused) ? focused : rows[0]?.part.id;
  return (
    <div
      className="parts-list"
      role="tree"
      aria-multiselectable={onSecondary ? true : undefined}
      aria-label={t('Parts')}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
          setIndicator('');
      }}
    >
      {rows.map(({part, level, siblings, index}, row) => {
        const assembly = part.kind === 'assembly';
        const hasChildren = parts.some(q => parentOf(q) === part.id);
        const open = expanded.has(part.id);
        const profile = part.profileSource ? parts.find((p) => p.id === part.profileSource)! : part;
        const box = bounds(profile.paths);
        const parent = parentOf(part);
        const inherited = !isolated && parent !== null && hidden.has(parent);
        const concealed = hidden.has(part.id);
        const isIsolated = isolated === part.id;
        const label = t(isIsolated ? 'End isolation for {name}' : isolated || concealed ? 'Isolate {name}' : 'Hide {name}', {name: t(part.name)});
        const state = t(isIsolated ? 'Isolated' : concealed ? 'Hidden' : 'Visible');
        const block = deletionBlock(part);
        return (
          <div
            className="scene-part-row"
            role="none"
            key={part.id}
            data-hidden={concealed}
            data-drop={indicator.startsWith(part.id + ':') ? indicator.slice(part.id.length + 1) : undefined}
            onDragOver={(e) => handleTarget(e, part)}
            onDrop={(e) => handleTarget(e, part)}
          >
            <button
              type="button"
              role="treeitem"
              draggable={!linkedMembers.has(part.id)}
              title={t(linkedMembers.has(part.id) ? 'Edit the source part to update this linked assembly.'
                : hierarchy ? 'Drag onto a panel or assembly to make it the parent.' :
                'Drag between parts to reorder, or onto an assembly to move inside.')}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', part.id);
                setDragged(part.id);
              }}
              onDragEnd={endDrag}
              aria-level={level}
              aria-posinset={index + 1}
              aria-setsize={siblings}
              aria-expanded={hasChildren ? open : undefined}
              aria-selected={part.id === selected || part.id === secondary}
              tabIndex={part.id === tabStop ? 0 : -1}
              ref={(node) => {
                if (node) buttons.current.set(part.id, node);
                else buttons.current.delete(part.id);
              }}
              style={{paddingInlineStart: 4 + Math.min(level - 1, 8) * 12}}
              onFocus={() => setFocused(part.id)}
              onKeyDown={(e) => keyDown(e, part, row)}
              onClick={e => onSecondary && (e.ctrlKey || e.metaKey) ? onSecondary(part) : onSelect(part)}
              onDoubleClick={() => {
                if (assembly || isPlaceholder(part)) onOpen(part.id);
              }}
            >
              <span
                className="tree-disclosure"
                aria-hidden="true"
                onClick={
                  hasChildren
                    ? (e) => {
                        e.stopPropagation();
                        if (e.detail <= 1) toggle(part.id);
                      }
                    : undefined
                }
                onDoubleClick={hasChildren ? (e) => e.stopPropagation() : undefined}
              >
                {hasChildren ? (open ? '▾' : '▸') : ''}
              </span>
              {assembly ? (
                <span className="assembly-symbol" aria-hidden="true">
                  ▦
                </span>
              ) : (
                <svg viewBox={[box.x, box.y, box.w, box.h].join(' ')} aria-hidden="true">
                  <path
                    d={pathData(profile.paths)}
                    fill={isPlaceholder(part) ? '#688899' : finishes[part.stock]}
                    fillRule="evenodd"
                  />
                </svg>
              )}
              <span className="tree-name">{t(part.name)}</span>
              <small>
                {part.profileSource
                  ? t('Linked clone')
                  : assembly
                    ? t('Assembly')
                    : isPlaceholder(part)
                      ? t('Placeholder')
                      : part.thickness + ' mm'}
              </small>
            </button>
            <button
              type="button"
              className="part-eye"
              aria-label={label}
              title={inherited ? t(hierarchy ? 'Show the parent part first.' : 'Show the enclosing assembly first.') : state + ' · ' + label}
              disabled={inherited}
              data-isolated={isIsolated || undefined}
              onClick={() => onToggleVisibility(part)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
                <circle cx="12" cy="12" r="3" />
                {isIsolated && <path d="M2 7V2h5m10 0h5v5M2 17v5h5m10 0h5v-5" />}
                {concealed && <path d="M3 3l18 18" strokeWidth="2.5" />}
              </svg>
            </button>
            <TrashButton
              label={t(assembly ? 'Delete {name} and its contents' : 'Delete {name}', {name: t(part.name)})}
              blocked={block && t(block)}
              onClick={() => onDelete(part)}
            />
          </div>
        );
      })}
      {dragged && (
        <div
          className="tree-root-drop"
          data-active={indicator === 'root'}
          onDragOver={(e) => handleTarget(e)}
          onDrop={(e) => handleTarget(e)}
        >
          {t('Move to project level')}
        </div>
      )}
    </div>
  );
}
