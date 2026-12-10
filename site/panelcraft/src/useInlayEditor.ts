import {useEffect, useRef, type RefObject} from 'react';
import {validateInlayProject, type InlayProject} from '../../inlayfit/src/model';
import {compile, maxProjectSize, type Project, type Scene} from './model';
import {exposedFaceOrigin, faceDesign, type PanelSide} from './panelInlays';

type Session = {
  window: Window;
  token: string;
  part: string;
  side: PanelSide;
  opened: boolean;
  design: InlayProject;
  original?: InlayProject;
  origin?: {x: number; y: number};
};

export function useInlayEditor(
  live: RefObject<Project>,
  change: (p: Project) => void,
  notify: (message: string) => void
) {
  const sessions = useRef(new Map<string, Session>());
  const update = useRef(change);
  update.current = change;
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== location.origin || !event.data) return;
      const session = sessions.current.get(event.data.token);
      if (!session || event.source !== session.window) return;
      const {window: editor, token, part, side} = session;
      const reply = (type: string, payload: object = {}) =>
        editor.postMessage({type, token, ...payload}, location.origin);
      if (event.data.type === 'panel-inlay-ready') {
        reply('panel-inlay-open', {
          project: session.design,
          part,
          side,
          panelName: live.current.parts.find((p) => p.id === part)?.name,
          resume: session.opened,
        });
        session.opened = true;
      }
      if (event.data.type !== 'panel-inlay-apply') return;
      try {
        const project = live.current;
        const piece = compile(project).byId.get(part);
        if (
          !piece ||
          piece.part.inlays?.[side] !== session.original ||
          JSON.stringify(exposedFaceOrigin(piece, side)) !== JSON.stringify(session.origin) ||
          JSON.stringify(faceDesign(piece, side).panelOutline) !== JSON.stringify(session.design.panelOutline)
        ) {
          reply('panel-inlay-error', {message: 'The panel changed. Reopen its face from PanelCraft.'});
          return;
        }
        const design = validateInlayProject({
          ...event.data.project,
          panelOutline: session.design.panelOutline,
          base: {
            ...event.data.project.base,
            width: session.design.base.width,
            height: session.design.base.height,
          },
        });
        if (JSON.stringify(design) === JSON.stringify(session.original)) {
          reply('panel-inlay-applied');
          return;
        }
        const next = {
          ...project,
          parts: project.parts.map((p) =>
            p.id === part ? {...p, inlays: {...p.inlays, [side]: design},
              ...(session.origin && {inlayOrigins: {...p.inlayOrigins, [side]: session.origin}}),
            } : p
          ),
        };
        if (JSON.stringify(next).length > maxProjectSize) throw Error();
        update.current(next);
        session.original = design;
        session.design = design;
        reply('panel-inlay-applied');
      } catch {
        reply('panel-inlay-error', {
          message: 'Could not apply this design. Check its dimensions or reduce its photo size.',
        });
      }
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [live]);
  return {
    reset: () => sessions.current.clear(),
    open(piece: Scene['pieces'][number], side: PanelSide) {
      const design = faceDesign(piece, side);
      const origin = exposedFaceOrigin(piece, side);
      // Keep at most one current editor session per face. A late apply from an older
      // window must never replace a newer version of the same panel.
      const existing = [...sessions.current.values()].find(
        (session) =>
          session.part === piece.part.id &&
          session.side === side &&
          session.original === piece.part.inlays?.[side] &&
          JSON.stringify(session.origin) === JSON.stringify(origin) &&
          JSON.stringify(session.design.panelOutline) === JSON.stringify(design.panelOutline)
      );
      const token = existing?.token ?? crypto.randomUUID();
      const url = new URL('../inlayfit/', location.href);
      url.searchParams.set('panelcraft', token);
      if (existing && !existing.window.closed) {
        try {
          if (existing.window.location.href === url.href) {
            existing.window.focus();
            return;
          }
        } catch {
          // A tab that navigated to another origin can no longer edit this face.
        }
      }
      const editor = window.open(url.href, '_blank');
      if (!editor) {
        notify('Allow this site to open InlayFit in a new tab.');
        return;
      }
      for (const [key, session] of sessions.current) {
        if (session.part === piece.part.id && session.side === side) sessions.current.delete(key);
      }
      sessions.current.set(token, {
        window: editor,
        token,
        part: piece.part.id,
        side,
        design,
        original: piece.part.inlays?.[side],
        origin,
        opened: existing?.opened ?? false,
      });
    },
  };
}
