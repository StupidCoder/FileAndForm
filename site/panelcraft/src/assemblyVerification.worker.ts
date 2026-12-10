import {verifyAssembly} from './assemblyVerification';
import {compile, type Project} from './model';

self.addEventListener('message', (event: MessageEvent<Project>) => {
  self.postMessage(verifyAssembly(compile(event.data)));
});
