"""作問用の正本を再生成する。教材のアプリ用データは読み取り専用。"""
from pathlib import Path
from runpy import run_path


if __name__ == '__main__':
    master = Path(__file__).resolve().parents[1] / '問題' / '正本リスト'
    run_path(str(master / 'build_masters.py'), run_name='__main__')
