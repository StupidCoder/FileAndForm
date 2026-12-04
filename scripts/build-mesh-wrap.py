"""Build the browser alpha wrapping kernel with Emscripten 4.0.16."""

import argparse
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory


def run(*arguments, **kwargs):
    subprocess.run(arguments, check=True, **kwargs)


def checkout(folder, repository, revision):
    folder.mkdir()
    run('git', 'init', '-q', cwd=folder)
    run('git', 'fetch', '-q', '--depth=1', repository, revision, cwd=folder)
    run('git', 'checkout', '-q', '--detach', 'FETCH_HEAD', cwd=folder)


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--emxx', default='em++')
parser.add_argument('--emcc', default='emcc')
args = parser.parse_args()
destination = Path(__file__).resolve().parents[1] / 'site' / 'meshtinker' / 'wrap'

with TemporaryDirectory(prefix='fileandform-mesh-wrap-') as workspace:
    work = Path(workspace)
    alpha = work / 'alpha-wrap'
    predicates = work / 'predicates'
    checkout(alpha, 'https://github.com/alecjacobson/alpha-wrap.git', '00564179c0c839db85514db97caaa6890944542a')
    checkout(predicates, 'https://github.com/danshapero/predicates.git', '49c33980c55e9576c558a30a066940c2e360fcc2')
    objects = []
    for unit in ('constants', 'predicates'):
        obj = work / f'{unit}.o'
        run(args.emcc, '-O3', '-ffp-contract=off', '-I', predicates / 'include', '-c', predicates / 'src' / f'{unit}.c', '-o', obj)
        objects.append(obj)
    modules = [alpha / 'src' / f'{unit}.cpp' for unit in ('predicates', 'aabb_tree', 'delaunay', 'alpha_wrap')]
    run(args.emxx, '-std=c++17', '-O3', '-ffp-contract=off', '-I', alpha / 'src', '-I', predicates / 'include',
        *modules, *objects, destination / 'bridge.cpp', '-sMODULARIZE=1', '-sEXPORT_ES6=1', '-sENVIRONMENT=web,worker',
        '-sALLOW_MEMORY_GROWTH=1', '-sMAXIMUM_MEMORY=268435456', '-sSTACK_SIZE=1048576',
        '-sEXPORTED_FUNCTIONS=_malloc,_free,_wrap_mesh,_wrap_positions,_wrap_indices,_wrap_vertex_count,_wrap_index_count,_wrap_release',
        '-sEXPORTED_RUNTIME_METHODS=HEAPF32,HEAPU32', '-o', destination / 'alpha-wrap-module.mjs')
    license_path = destination.parents[2] / 'public' / 'meshtinker' / 'alpha-wrap-LICENSE.txt'
    license_path.parent.mkdir(exist_ok=True, parents=True)
    shutil.copyfile(alpha / 'LICENSE', license_path)
