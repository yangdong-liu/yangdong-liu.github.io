# 留影室 维护说明

网页入口是 `movie/index.html`。页面使用相对路径和静态 JSON，随本站部署到 `/movie/`。在仓库根目录运行以下命令，然后访问 [本地预览](http://127.0.0.1:8765/movie/)。

```sh
python -m http.server 8765 --bind 127.0.0.1
```

## 更新观影记录

[每日同步任务](https://github.com/yangdong-liu/yangdong-liu.github.io/actions/workflows/movie-sync.yml) 计划在北京时间 07:17 运行。每天核对全部公开分页，包括旧片的评分和短评。通过校验后，只提交有变化的数据和资源，调用 deploy.yml 重新发布。页脚显示数据最后变化日期。云端任务失败时保留上次已发布的数据。任务可能随平台负荷延迟，公开仓库连续 60 天没有活动时会暂停定时任务，可在 Actions 中重新启用。[GitHub 定时任务说明](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)

需要提前同步时，可在任务页面手动运行。选中 recent_only 可只检查最近记录，无法和旧数据连续匹配时会转为全量。脚本只读取 [policat 的公开记录](https://movie.douban.com/people/policat/collect)，不需要账号凭据。安装 Python 3、cwebp、Node.js 22 及以下 Python 依赖后，在仓库根目录运行。

```sh
python -m pip install beautifulsoup4 requests playwright Pillow
python -m playwright install chromium
python -m unittest discover -s movie/_tools -p 'test_sync.py'
python movie/_tools/sync.py --full
python movie/_tools/posters.py --auto
python movie/_tools/stills.py --auto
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

18 份专业片单均按注明的版本展示，日常同步仅更新观影记录及相关图片和字形。个人十佳以 unranked 标注，列序只用于还原来源顺序。951 部可用豆瓣编号匹配，另 20 部未能确认对应条目，暂以 IMDb 编号展示，可能无法排除同一部电影的豆瓣记录。bookmarks.json 仅用于还原以往加入想看、现已退出全部片单的电影，不参加榜单统计和推荐。

多榜筛选可用地址保存，例如[《视与听》影评人和导演共同选出的未看影片](https://yangdong-liu.github.io/movie/#lists?list=bfict,bfidir&min=2&status=unseen)。可跨分类选择片单，选两份以上默认显示交集，改成「任一收录」可查看并集。

## 推荐

`library.js` 以用户自己的平均分为基准，结合导演、类型、地区、年代、片单以及地区与类型等组合的评分差异，样本少则降低影响。低分可降低偏好，近期评分权重略高。入榜次数和排名只起辅助作用。点「找相似影片」时还会考虑与指定影片的共同特征。

每次进入或换批都按个人偏好加权抽取，默认一批 12 部。优先展示近期没出现的作品，分散导演、地区、年代，给此前没看过的导演留出位置。当前浏览器只在 localStorage 保存最近 96 个推荐编号和想看清单，筛选范围较窄时可能更早重复。推荐计算及历史评分留在浏览器内，不上传给推荐服务。

用 `node movie/_tools/evaluate.mjs` 复核历史排序。把有个人评分的入榜作品分成八组，逐组隐藏，用剩余记录计算偏好，比较同组评分不同的影片对。排序分数相同各算半次。该测试评估基础排序，不加入每次换批的随机因素，不预测新片命中率。

## 展示资源

首页每次载入都会将所有五星影片随机排序，每 10 秒切换。可以用暂停按钮、方向键和左右滑动控制。启用系统的减少动态效果选项时默认暂停。舞台代码位于 `spotlight.js`。

新增五星记录会自动进入轮播，未配横图时会显示该片海报。横图存放在 `art/stills/豆瓣编号.webp`，将其编号和手机端主体横向位置百分比写入 `data/stills.json` 即可。新增横幅取自豆瓣、TMDB 和 Cinemeta，影片编号与来源线索见 `_tools/stills.tsv`，可用 `python movie/_tools/stills.py` 补回缺失的横图。

本地剧照来自 [TheTVDB · 德州巴黎](https://artworks.thetvdb.com/banners/v4/movie/3565/backgrounds/6729fa3bba408.jpg) 和 Cinemeta 的 [步履不停](https://images.metahub.space/background/large/tt1087578/img)、[八部半](https://images.metahub.space/background/large/tt0056801/img)、[完美的日子](https://images.metahub.space/background/large/tt27503384/img)、[你的名字。](https://images.metahub.space/background/large/tt5311514/img)。海报取自豆瓣、公开榜单影片对应的 MetaHub 以及 [GentextS6 海报数据集](https://huggingface.co/datasets/GentextS6/10k_movie_posters)。图片权利归各自权利人所有。

字体使用 [Ma Shan Zheng](https://github.com/google/fonts/tree/main/ofl/mashanzheng)、[Noto Serif SC](https://github.com/google/fonts/tree/main/ofl/notoserifsc) 和 [Bodoni Moda](https://github.com/google/fonts/tree/main/ofl/bodonimoda) 的本地子集，授权文件在 `movie/fonts/`。如果新增片名中有未覆盖的文字，系统会用备用字体显示。安装 fonttools 和 brotli 后，可运行 `python movie/_tools/title_font.py /path/to/MaShanZheng-Regular.ttf` 按最新五星数据重新生成子集。

`_tools` 目录由 Jekyll 忽略。部署工作流会在 `movie/` 资源发生变更并推送到主分支时重新构建。
