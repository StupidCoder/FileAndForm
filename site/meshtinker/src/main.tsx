import { createRoot } from 'react-dom/client';
import { mountFooter } from '../../shared/footer.js';
import { mountHeader } from '../../shared/header.js';
import '../../shared/editor-header.css';
import App from './App';
import './styles.css';

const icon = new URL('./meshtinker-mark.svg', import.meta.url).href;
const toolbar = mountHeader(document.getElementById('site-header')!, { title: 'File & Form - MeshTinker', icon })!;
mountFooter(document.getElementById('site-footer')!);
createRoot(document.getElementById('root')!).render(<App toolbar={toolbar}/>);
