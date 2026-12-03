import { landingMessages } from './landing-messages.js';
import { mountHeader } from './shared/header.js';
import { mountFooter } from './shared/footer.js';

const copyAttributes = [
  ['data-i18n', 'textContent'],
  ['data-i18n-alt', 'alt'],
  ['data-i18n-content', 'content'],
];
const copies = copyAttributes.flatMap(([marker, attribute]) =>
    [...document.querySelectorAll(`[${marker}]`)].map(node => {
      const isText = attribute === 'textContent';
      return {
        node,
        key: node.getAttribute(marker),
        attribute,
        original: isText ? node.textContent : node.getAttribute(attribute),
      };
    }),
);

function translateLanding() {
  const language = window.fileAndFormPreferences.language;
  const messages = landingMessages[language] ?? {};
  for (const { node, key, attribute, original } of copies) {
    const value = messages[key] ?? original;
    if (attribute === 'textContent') node.textContent = value;
    else node.setAttribute(attribute, value);
  }
}

mountHeader(document.querySelector('#site-header'));
mountFooter(document.querySelector('#site-footer'), true);
document.addEventListener('fileandform:preferences', translateLanding);
translateLanding();
