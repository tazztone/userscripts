#!/usr/bin/env python3
"""Universal pre-commit hook: Auto-bumps patch versions for any staged userscripts (*.user.js) and syncs their adjacent README.md / README.de.md files."""

import glob
import os
import re
import subprocess
import sys

REPO_ROOT = os.path.dirname(os.path.abspath(__file__))


def process_script(script_relpath):
    script_abspath = os.path.join(REPO_ROOT, script_relpath)
    if not os.path.exists(script_abspath):
        return

    # Skip reference, template, site demo bundles, beta artifacts, or example scripts
    if script_relpath.endswith('.beta.user.js'):
        return
    parts = set(script_relpath.replace('\\', '/').split('/'))
    if {'references', 'example', 'demo', 'site'}.intersection(parts):
        return

    with open(script_abspath, 'r', encoding='utf-8') as f:
        content = f.read()

    # Match standard userscript @version (e.g. // @version 1.2.3)
    pattern = r'(//\s*@version\s+)(\d+)\.(\d+)\.(\d+)'
    match = re.search(pattern, content)
    if not match:
        return

    new_content = re.sub(
        pattern,
        lambda m: f"{m.group(1)}{m.group(2)}.{m.group(3)}.{int(m.group(4)) + 1}",
        content,
        count=1
    )
    extracted_version = f"{match.group(2)}.{match.group(3)}.{int(match.group(4)) + 1}"

    with open(script_abspath, 'w', encoding='utf-8') as f:
        f.write(new_content)
    subprocess.run(['git', 'add', script_abspath], check=True)

    # Sync adjacent README.md / README.de.md in the same directory if present
    script_dir = os.path.dirname(script_abspath)
    for readme_name in ('README.md', 'README.de.md'):
        readme_path = os.path.join(script_dir, readme_name)
        if os.path.exists(readme_path):
            with open(readme_path, 'r', encoding='utf-8') as f:
                readme_content = f.read()

            new_readme = re.sub(
                r'\(v\d+\.\d+\.\d+\)',
                f'(v{extracted_version})',
                readme_content,
                count=1
            )
            if new_readme != readme_content:
                with open(readme_path, 'w', encoding='utf-8') as f:
                    f.write(new_readme)
                subprocess.run(['git', 'add', readme_path], check=True)

    # Sync src/app.js if modular structure exists
    app_path = os.path.join(script_dir, 'src', 'app.js')
    if os.path.exists(app_path):
        with open(app_path, 'r', encoding='utf-8') as f:
            app_content = f.read()
        new_app_content = re.sub(pattern, lambda m: f"{m.group(1)}{extracted_version}", app_content, count=1)
        # Runtime version fallback must match the header or build --check fails on drift
        new_app_content = re.sub(r"(\|\|\s*')\d+\.\d+\.\d+(')", f"\\g<1>{extracted_version}\\g<2>", new_app_content, count=1)
        if new_app_content != app_content:
            with open(app_path, 'w', encoding='utf-8') as f:
                f.write(new_app_content)
            subprocess.run(['git', 'add', app_path], check=True)
            build_tool = os.path.join(script_dir, 'tools', 'build.js')
            if os.path.exists(build_tool):
                subprocess.run(['node', 'tools/build.js'], cwd=script_dir, check=True)
                subprocess.run(['node', 'tools/build.js', '--check'], cwd=script_dir, check=True)
                subprocess.run(['git', 'add', script_abspath], check=True)
                demo_bundle = os.path.join(script_dir, 'site', 'demo', 'toppreise.user.js')
                if os.path.exists(demo_bundle):
                    subprocess.run(['git', 'add', '-f', demo_bundle], check=True)

    # Sync package.json if it exists
    pkg_path = os.path.join(script_dir, 'package.json')
    if os.path.exists(pkg_path):
        with open(pkg_path, 'r', encoding='utf-8') as f:
            pkg_content = f.read()
        new_pkg_content = re.sub(r'("version"\s*:\s*")\d+\.\d+\.\d+(")', f"\\g<1>{extracted_version}\\g<2>", pkg_content, count=1)
        if new_pkg_content != pkg_content:
            with open(pkg_path, 'w', encoding='utf-8') as f:
                f.write(new_pkg_content)
            subprocess.run(['git', 'add', pkg_path], check=True)

    # Sync site/index.html if it exists (marketing badge, install CTAs, and i18n dictionaries)
    site_index_path = os.path.join(script_dir, 'site', 'index.html')
    if os.path.exists(site_index_path):
        with open(site_index_path, 'r', encoding='utf-8') as f:
            site_content = f.read()
        new_site_content = re.sub(
            r'v\d+\.\d+\.\d+(\s*•\s*Open Source|\))',
            f'v{extracted_version}\\g<1>',
            site_content
        )
        if new_site_content != site_content:
            with open(site_index_path, 'w', encoding='utf-8') as f:
                f.write(new_site_content)
            subprocess.run(['git', 'add', site_index_path], check=True)

    script_name = os.path.basename(script_relpath)
    print(f"🚀 [pre-commit] Auto-bumped {script_name} to v{extracted_version}")


def check_toppreise_quality_gates(toppreise_dir):
    print("🔍 [pre-commit] Running Toppreise quality gates...")
    try:
        # 1. Build bundle to ensure compiled output matches src/
        subprocess.run(['node', 'tools/build.js'], cwd=toppreise_dir, check=True)
        bundle_path = os.path.join(toppreise_dir, 'toppreise.user.js')
        subprocess.run(['git', 'add', bundle_path], check=True)
        demo_bundle = os.path.join(toppreise_dir, 'site', 'demo', 'toppreise.user.js')
        if os.path.exists(demo_bundle):
            subprocess.run(['git', 'add', '-f', demo_bundle], check=True)

        # 2. Check drift gate
        subprocess.run(['node', 'tools/build.js', '--check'], cwd=toppreise_dir, check=True)

        # 3. Fast unit tests (<100ms)
        unit_test_dir = os.path.join(toppreise_dir, 'tests', 'unit')
        unit_test_files = sorted(glob.glob(os.path.join(unit_test_dir, '*.test.js')))
        subprocess.run(['node', '--test'] + unit_test_files, cwd=toppreise_dir, check=True)

        # 4. Module size advisory (warning-only, never fails the commit)
        print("🔍 [pre-commit] Checking Toppreise module sizes...")
        subprocess.run(['node', 'tools/check-modules.js'], cwd=toppreise_dir)

        print("✅ [pre-commit] All Toppreise quality gates passed successfully!")
    except subprocess.CalledProcessError as e:
        print(f"❌ [pre-commit] Quality gate failed (exit code {e.returncode})")
        return False
    return True


def get_staged_files():
    try:
        return subprocess.check_output(
            ['git', 'diff', '--cached', '--name-only'],
            text=True
        ).splitlines()
    except subprocess.CalledProcessError:
        return []


def main():
    staged_files = get_staged_files()

    # If any file in toppreise/ is staged, run quality gates
    toppreise_staged = any(path.startswith('toppreise/') for path in staged_files)
    if toppreise_staged:
        toppreise_dir = os.path.join(REPO_ROOT, 'toppreise')
        if not check_toppreise_quality_gates(toppreise_dir):
            return 1
        # Re-read staged files after quality gate may have staged the bundle
        staged_files = get_staged_files()

    # Hugging Face fast logic test (ex-CI gate)
    hf_test = os.path.join('huggingface', 'tests', 'test_logic.js')
    hf_staged = any(path.startswith('huggingface/') for path in staged_files)
    if hf_staged and os.path.exists(os.path.join(REPO_ROOT, hf_test)):
        print("🔍 [pre-commit] Running Hugging Face unit test...")
        try:
            subprocess.run(['node', '--test', hf_test], cwd=REPO_ROOT, check=True)
        except subprocess.CalledProcessError as e:
            print(f"❌ [pre-commit] Hugging Face gate failed (exit code {e.returncode})")
            return 1

    staged_userscripts = [
        path for path in staged_files
        if path.endswith('.user.js')
    ]

    try:
        for script_path in staged_userscripts:
            process_script(script_path)
    except subprocess.CalledProcessError as e:
        print(f"❌ [pre-commit] Version bump failed (exit code {e.returncode})")
        return 1

    return 0


if __name__ == '__main__':
    sys.exit(main())

