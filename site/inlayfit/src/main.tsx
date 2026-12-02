import { createRoot } from 'react-dom/client';
import { mountFooter } from '../../shared/footer.js';
import { mountHeader } from '../../shared/header.js';
import '../../shared/editor-header.css';
import InlayApp from './InlayApp';
import './styles.css';

const icon = new URL('./inlayfit-mark.svg', import.meta.url).href;
const toolbar = mountHeader(document.getElementById('site-header')!, { title: 'File & Form - InlayFit', icon })!;
mountFooter(document.getElementById('site-footer')!);
createRoot(document.getElementById('root')!).render(<InlayApp toolbar={toolbar}/>);
