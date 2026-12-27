"""arcade 저장소의 릴리스(rental)에 있는 대여점 파일을 이 저장소의 rental/ 에 옮겨 놓는다. files.yml 이 20분마다 돌린다.

rental/<id>.bin     릴리스의 <id>.html 과 똑같은 파일. 주소를 바로 열면 게임이 돌지 않고 받아지게 하려고 이름만 .bin 이다.
                    대여점의 다운로드 단추가 받을 때 <id>.html 로 되돌려 준다.
rental/files.json   무엇이 언제 올라간 것인지. 대여점은 이것을 보고, 여기 있는 것이 최신이면 여기서 받게 한다.

깃허브는 100MB 넘는 파일을 저장소에 안 받는다. 그만큼 커진 파일은 옮기지 않고, 대여점은 그 파일만 릴리스에서 받게 한다.
큰 파일이 기록에 쌓이지 않게, 이 스크립트가 만든 커밋은 하나만 두고 고쳐 쓴다. 사람이 올린 커밋은 건드리지 않는다.

받아 간 횟수(대여점 주소 뒤에 ?count 를 붙이면 보인다)
  깃허브는 릴리스 파일마다 횟수를 세지만, 파일을 바꿔 올리면 0부터 다시 세고, 사이트에 있는 파일은 아예 안 센다.
  사이트에서 받은 것   대여점은 누를 때마다 이 저장소 릴리스 tally 의 점 하나짜리 그림 <id>.gif 도 부른다. 그 그림의 횟수가 받아 간 횟수다.
  깃허브에서 받은 것   돌 때마다 횟수를 적어 두고, 파일이 바뀌었으면 그때까지 센 것을 더해 둔다. 적는 곳은 릴리스 tally 의 본문이다.
                       <id>: [파일 번호, 마지막으로 본 횟수, 그 가운데 자동 작업이 받은 횟수, 전에 올렸던 파일들의 횟수]
"""
import base64, hashlib, json, os, subprocess, sys, time

FROM, TAG, HERE = 'aaffffffffff123-lang/arcade', 'rental', os.environ.get('GITHUB_REPOSITORY', '')
ME = 'github-actions[bot]'
def run(*a, **k): return subprocess.run(a, check=True, capture_output=True, text=True, **k).stdout.strip()

there = [a for a in json.loads(run('gh', 'api', f'repos/{FROM}/releases/tags/{TAG}'))['assets'] if a['name'].endswith('.html')]
try: here = json.load(open('rental/files.json', encoding='utf-8'))
except FileNotFoundError: here = {}
if len(there) < 5: sys.exit('릴리스를 제대로 못 읽음')

def tally():
    try: log = json.loads(run('gh', 'api', f'repos/{HERE}/releases/tags/tally'))
    except subprocess.CalledProcessError: log = json.loads(run('gh', 'api', '--method', 'POST', f'repos/{HERE}/releases', '-f', 'tag_name=tally', '-f', 'name=대여점 다운로드 횟수', '-f', 'body={}', '-F', 'prerelease=true'))
    ids, dots = {a['name'][:-5]: a for a in there}, {a['name'] for a in log['assets']}
    for id in ids:
        if f'{id}.gif' in dots: continue
        with open(f'/tmp/{id}.gif', 'wb') as f: f.write(base64.b64decode('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'))
        run('gh', 'release', 'upload', 'tally', f'/tmp/{id}.gif', '-R', HERE)
    book, shop = json.loads(log['body'] or '{}'), 'rental-shop'
    again = shop in book and shop in ids and book[shop][0] != ids[shop]['id']  # 대여점 파일을 다시 묶을 때는 안 바뀐 게임 파일을 한 번씩 받는다
    for id, a in ids.items():
        n, was = a['download_count'], book.get(id)
        if not was: book[id] = [a['id'], n, 0, 0]
        elif was[0] != a['id']: book[id] = [a['id'], n, 1, was[3] + max(0, was[1] - was[2])]  # 1 은 여기서 옮기느라 받는 것
        else: book[id] = [was[0], max(n, was[1]), was[2] + (again and id != shop), was[3]]
    body = json.dumps(book, separators=(',', ':'))
    if body != log['body']: run('gh', 'api', '--method', 'PATCH', f"repos/{HERE}/releases/{log['id']}", '-f', f'body={body}')

try:
    if HERE: tally()
except Exception as e: print('횟수를 못 적음:', getattr(e, 'stderr', '') or e)  # 횟수 때문에 파일 옮기는 일이 멈추면 안 된다
gone = [id for id in here if not any(a['name'] == id + '.html' and a['size'] < 95e6 for a in there)]
new = [a for a in there if a['state'] == 'uploaded' and a['size'] < 95e6 and here.get(a['name'][:-5], {}).get('sum') != a['digest']]
if not new and not gone: print('새로 올라간 파일 없음'); sys.exit()

os.makedirs('rental', exist_ok=True); moved = []
for a in new:
    id, path = a['name'][:-5], f"rental/{a['name'][:-5]}.bin"
    for n in range(4):  # 새 파일로 바뀌는 중이면 잠깐 없을 수 있다
        r = subprocess.run(['curl', '-fsSL', '--max-time', '300', '-o', path, a['browser_download_url']]); body = open(path, 'rb').read() if r.returncode == 0 else b''
        if 'sha256:' + hashlib.sha256(body).hexdigest() == a['digest']: break
        time.sleep(5 * (n + 1))
    else: print('못 받음', id); subprocess.run(['rm', '-f', path]); continue
    here[id] = {'at': a['updated_at'], 'size': a['size'], 'sum': a['digest']}; moved.append(id)
if not moved and not gone: sys.exit(1)
for id in gone: del here[id]
json.dump(dict(sorted(here.items())), open('rental/files.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)

git = lambda *a: run('git', '-c', f'user.name={ME}', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', *a)
was = git('rev-parse', 'HEAD'); mine = git('log', '-1', '--format=%an') == ME
git('add', '--sparse', 'rental/files.json', *[f'rental/{i}.bin' for i in moved])
if gone: git('rm', '-q', '--cached', '--sparse', '--ignore-unmatch', *[f'rental/{i}.bin' for i in gone])
git('commit', '-q', *(['--amend'] if mine else []), '-m', '대여점 파일')
git('push', '-q', f'--force-with-lease=main:{was}', 'origin', 'HEAD:main')
if HERE: run('gh', 'api', '--method', 'POST', f'repos/{HERE}/pages/builds')  # 액션이 올린 커밋은 사이트를 저절로 다시 만들지 않는다
print('옮김', ' '.join(moved) or '없음', '| 뺌', ' '.join(gone) or '없음')
