# 留影室 维护说明

网页入口是 `movie/index.html`。页面使用相对路径和静态 JSON，随本站部署到 `/movie/`。在仓库根目录运行以下命令，然后访问 [本地预览](http://127.0.0.1:8765/movie/)。

```sh
python -m http.server 8765 --bind 127.0.0.1
```

## 更新观影记录

页面展示手动更新的快照。脚本只读取 [policat 的公开记录](https://movie.douban.com/people/policat/collect)，不需要账号凭据。安装 Python 3、cwebp、Node.js 22 及以下 Python 依赖后，在仓库根目录运行。

```sh
python -m pip install beautifulsoup4 requests playwright
python -m playwright install chromium
python movie/_tools/sync.py
python movie/_tools/posters.py --mobile --lists
node movie/_tools/check.mjs
```

- 每次同步使用一个新临时目录。若连接中断，使用 `python movie/_tools/sync.py --cache 上次打印的目录` 续传。豆瓣又有新记录时应重新开始，避免旧分页混入新记录。
- 同步会核对页数、日期顺序、影片编号唯一性和可见数量。2026-12-26 的两种公开视图均显示 677 条，豆瓣页头为 679 条。未显示的条目不计入统计或已看排除。
- 手机端海报缺失时可以再用 `python movie/_tools/posters.py --collection 本次缓存目录` 读取桌面版。已有海报会跳过。手动补入 `movie/p/影片编号.webp` 后，运行 `python movie/_tools/posters.py` 刷新缺图列表。海报加载失败时显示文字封面。
- 想看清单只保存在所在浏览器和站点的 localStorage 中，预览站和线上站的清单彼此独立。统计、搜索和推荐在浏览器本地完成。
- 网页设有 noindex。公开发布后，知道地址的人仍然能访问所有静态文件，包括观影记录、评分和短评。在需要访问控制时使用本机预览或受保护的托管服务。

## 更新榜单

`lists_sources.json` 记录来源、版本和条目数，`lists.tsv` 记录每部电影的公开标识符和所属榜单。将排名或颁奖年份写入相应的 `on_*` 列，空白代表未收录。修改后执行以下命令。

```sh
python movie/_tools/lists.py
python movie/_tools/lists.py --check
python movie/_tools/posters.py --lists
node movie/_tools/check.mjs
```

当前榜单均按快照版本显示，IMDb 使用 2025-08-20 快照。豆瓣和榜单通过豆瓣条目编号直接匹配。没有可确认的豆瓣条目时以 IMDb 编号独立展示，避免同名误配。评分偏好按导演、类型、地区和年代统计，单个样本的影响按该组样本数折减。推荐详情列出同导演高分作品或具体入榜名次，排序公式位于 `library.js`。

多榜筛选可用地址记录，如 [豆瓣和 IMDb 共同收录的未看作品](http://127.0.0.1:8765/movie/#lists?list=douban,imdb&min=2&status=unseen)。选择两份或更多榜单时默认取交集，改为「任一收录」可查看并集。

## 展示资源

首页每次载入都会将所有五星影片随机排序，每 10 秒切换。可以用暂停按钮、方向键和左右滑动控制。启用系统的减少动态效果选项时默认暂停。舞台代码位于 `spotlight.js`。

新增五星记录会自动进入轮播，未配横图时会显示该片海报。横图存放在 `art/stills/豆瓣编号.webp`，将其编号和手机端主体横向位置百分比写入 `data/stills.json` 即可。新增横幅取自豆瓣、TMDB 和 Cinemeta，影片编号与来源线索见 `_tools/stills.tsv`，可用 `python movie/_tools/stills.py` 补回缺失的横图。

本地剧照来自 [TheTVDB · 德州巴黎](https://artworks.thetvdb.com/banners/v4/movie/3565/backgrounds/6729fa3bba408.jpg) 和 Cinemeta 的 [步履不停](https://images.metahub.space/background/large/tt1087578/img)、[八部半](https://images.metahub.space/background/large/tt0056801/img)、[完美的日子](https://images.metahub.space/background/large/tt27503384/img)、[你的名字。](https://images.metahub.space/background/large/tt5311514/img)。海报取自豆瓣、公开榜单影片对应的 MetaHub 以及 [GentextS6 海报数据集](https://huggingface.co/datasets/GentextS6/10k_movie_posters)。图片权利归各自权利人所有。

字体使用 [Ma Shan Zheng](https://github.com/google/fonts/tree/main/ofl/mashanzheng)、[Noto Serif SC](https://github.com/google/fonts/tree/main/ofl/notoserifsc) 和 [Bodoni Moda](https://github.com/google/fonts/tree/main/ofl/bodonimoda) 的本地子集，授权文件在 `movie/fonts/`。如果新增片名中有未覆盖的文字，系统会用备用字体显示。安装 fonttools 和 brotli 后，可运行 `python movie/_tools/title_font.py /path/to/MaShanZheng-Regular.ttf` 按最新五星数据重新生成子集。

`_tools` 目录由 Jekyll 忽略。部署工作流会在 `movie/` 资源发生变更并推送到主分支时重新构建。
