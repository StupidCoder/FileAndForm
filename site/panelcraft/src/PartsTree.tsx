import {TrashButton} from '../../shared/TrashButton';
import {useEffect, useRef, useState, type DragEvent, type KeyboardEvent} from 'react';
import {bounds, pathData} from '../../cutcharm/src/geometry';
import {finishes, isPlaceholder, type Part, type Project} from './model';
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
  onToggleVisibility: (id: string) => void;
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
  onToggleVisibility,
  deletionBlock,
  onDelete,
}: Props) {
  const {parts} = project;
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
    const inside = part?.kind === 'assembly' && y >= 0.25 && y <= 0.75;
    const after = part && !inside && y >= 0.5;
    const siblings = parts.filter((p) => p.owner === part?.owner);
    const destination: TreeDestination = {
      owner: inside ? part.id : (part?.owner ?? null),
      before: !part || inside ? null : after ? (siblings[siblings.indexOf(part) + 1]?.id ?? null) : part.id,
    };
    const mode = inside ? 'inside' : after ? 'after' : 'before';
    if (part?.id === dragged || moveScenePart(project, dragged, destination) === project) {
      setIndicator('');
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (e.type === 'drop') {
      onMove(dragged, destination);
      endDrag();
    } else setIndicator(part ? part.id + ':' + mode : 'root');
  }
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [focused, setFocused] = useState(selected);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  // Reveal the editing path when selection changes elsewhere (canvas or cut sheet).
  const ancestors: string[] = [];
  let owner = parts.find((p) => p.id === selected)?.owner;
  if (selected === scope) ancestors.push(selected);
  while (owner) {
    ancestors.push(owner);
    owner = parts.find((p) => p.id === owner)?.owner;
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
    const members = parts.filter((p) => p.owner === parent);
    members.forEach((part, index) => {
      rows.push({part, level, index, siblings: members.length});
      if (part.kind === 'assembly' && expanded.has(part.id)) visit(part.id, level + 1);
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
        if (part.kind === 'assembly') {
          if (!expanded.has(part.id)) toggle(part.id);
          else if (rows[index + 1]?.part.owner === part.id) next = rows[index + 1].part.id;
        }
        break;
      case 'ArrowLeft':
        if (expanded.has(part.id)) toggle(part.id);
        else next = part.owner;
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
      aria-label={t('Scene parts')}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
          setIndicator('');
      }}
    >
      {rows.map(({part, level, siblings, index}, row) => {
        const assembly = part.kind === 'assembly';
        const hasChildren = assembly && parts.some((q) => q.owner === part.id);
        const open = expanded.has(part.id);
        const profile = part.profileSource ? parts.find((p) => p.id === part.profileSource)! : part;
        const box = bounds(profile.paths);
        const inherited = !!part.owner && hidden.has(part.owner);
        const concealed = hidden.has(part.id);
        const label = t(concealed ? 'Show {name}' : 'Hide {name}', {name: t(part.name)});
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
              draggable
              title={t('Drag between parts to reorder, or onto an assembly to move inside.')}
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
              title={inherited ? t('Show the enclosing assembly first.') : label}
              disabled={inherited}
              onClick={() => onToggleVisibility(part.id)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
                <circle cx="12" cy="12" r="3" />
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
