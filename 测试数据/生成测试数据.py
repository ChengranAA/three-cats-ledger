"""生成模拟账单（全部是编的）。日期跟着今天走，想要新的就再运行一次：python3 生成测试数据.py"""
import json, random
from datetime import datetime, timedelta
from pathlib import Path

R = random.Random(20)
NOW = datetime.now()
HERE = Path(__file__).parent
BUDGET = 6500
RATES = {'JPY': 0.048, 'HKD': 0.92, 'USD': 7.1}  # 随手编的汇率，只为测试
KINDS = {
    'udemotrip': dict(n='旅行', i='train', c='#8ecbe0', cat='tabby', inc=False),
    'udemoflower': dict(n='鲜花', i='flower', c='#f7c5cf', cat='orange', inc=False),
    'udemosell': dict(n='卖闲置', i='tag', c='#a8cdb6', cat='black', inc=True),
}
# 类别: (每天发生的概率, 最低, 最高, 几点, 备注)
DAILY = {
    'food': (.95, 12, 48, 12, ['午饭', '牛肉面', '黄焖鸡', '麻辣烫', '和同事吃饭', '']),
    'drink': (.4, 9, 32, 15, ['拿铁', '杨枝甘露', '珍珠奶茶', '美式', '']),
    'veg': (.35, 15, 90, 18, ['番茄鸡蛋', '水果', '一周的菜', '']),
    'snack': (.22, 5, 40, 20, ['薯片', '小蛋糕', '冰淇淋', '']),
    'bus': (.6, 2, 9, 8, ['地铁', '公交', '']),
    'bag': (.09, 39, 320, 21, ['洗衣液', '毛衣', '收纳盒', '']),
    'game': (.08, 30, 160, 19, ['电影票', '桌游', '']),
    'med': (.025, 20, 180, 10, ['感冒药', '挂号']),
    'book': (.04, 25, 120, 22, ['小说', '网课']),
    'star': (.03, 5, 60, 17, ['打印', '快递费', '']),
    'udemoflower': (.05, 19, 69, 11, ['郁金香', '向日葵', '']),
}
rows = {}

def add(d, k, yuan, n='', inc=False, hour=12, cur=None):
    at = d.replace(hour=hour, minute=R.randrange(60), second=R.randrange(60), microsecond=0)
    if at > NOW:
        return
    t = dict(a=round(yuan * 100), k=k, inc=inc, n=n, d=f'{d:%Y-%m-%d}', t=int(at.timestamp() * 1000))
    if cur:
        t.update(c=cur, o=round(yuan * 100), r=RATES[cur], a=round(yuan * 100 * RATES[cur]))
    rows[f'demo-{len(rows) + 1:04d}'] = t

def save(name, t, **s):
    p = HERE / name
    p.write_text(json.dumps(dict(app='cat-ledger', v=1, budget=0, cur='CNY', kinds={}, rates={}, t=t) | s,
                            ensure_ascii=False, indent=1), 'utf-8')
    print(name, len(t), '笔')

def back(n):  # n 个月前的 1 号
    m = NOW.year * 12 + NOW.month - 1 - n
    return datetime(m // 12, m % 12 + 1, 1)

for ago in range(5, -1, -1):
    first = back(ago)
    day = lambda n: first + timedelta(days=n - 1)
    add(day(1), 'house', 2600, '房租', hour=9)
    add(day(6), 'house', R.uniform(60, 190), '水电费', hour=9)
    add(day(8), 'house', 59, '话费', hour=9)
    add(day(10), 'wallet', 9800, '工资', True, 10)
    add(day(12), 'paw', R.uniform(120, 260), '猫粮', hour=20)
    add(day(20), 'paw', R.uniform(35, 90), '猫砂', hour=20)
    add(day(18), 'up', R.uniform(15, 80), '基金收益', True, 9)
    if ago % 2 == 0:
        add(day(15), 'laptop', R.uniform(400, 1500), '接的小单子', True, 21)
    if ago in (1, 4):
        add(day(9), 'udemosell', R.uniform(50, 300), '旧相机', True, 16)
    if ago == 3:  # 旅行月：外币，并且超预算
        add(day(3), 'udemotrip', 2150, '机票', hour=22)
        for n, k, x, c, note in [(13, 'udemotrip', 14800, 'JPY', '民宿两晚'), (13, 'food', 1280, 'JPY', '拉面'),
                                 (14, 'udemotrip', 2400, 'JPY', '水族馆'), (14, 'bag', 5980, 'JPY', '伴手礼'),
                                 (15, 'food', 3600, 'JPY', '寿司'), (16, 'drink', 38, 'HKD', '转机咖啡')]:
            add(day(n), k, x, note, hour=13, cur=c)
    if ago == 2:
        add(day(5), 'red', 200, '生日红包', True, 12)
        add(day(22), 'book', 12.99, '电子书', hour=22, cur='USD')
    if ago == 1:
        add(day(25), 'gift', 1500, '季度奖', True, 10)
    if ago == 0:
        add(day(11), 'star2', 36.5, '退税', True, 10)
    d = first
    while d.month == first.month:
        for k, (p, lo, hi, hour, notes) in DAILY.items():
            if R.random() < p:
                add(d, k, round(R.uniform(lo, hi), R.choice([0, 1, 2])), R.choice(notes), hour=hour)
        d += timedelta(days=1)
save('模拟账单-半年.json', rows, budget=BUDGET * 100, kinds=KINDS, rates=RATES)

main, rows = rows, {}
old = back(12)
for i, (k, x, n, inc) in enumerate([
    ('food', .01, '一分钱', False), ('bag', 9999999.99, '超大金额', False), ('wallet', 9999999.99, '超大收入', True),
    ('food', 23.5, '备注特别特别长' * 5 + '一共四十个字', False), ('drink', 18, '🐱🧋✨表情备注', False),
    ('star', 6.66, '<b>尖括号</b> & "引号"', False), ('veg', 8, 'English note with spaces', False),
    ('nosuchkind', 12, '类别不存在，应归到其他', False), ('bus', 3, '同一天很多笔', False), ('bus', 3, '同一天很多笔', False)]):
    add(old + timedelta(days=i // 3), k, x, n, inc)
edge = {k.replace('demo', 'edge'): v for k, v in rows.items()}
ok = dict(a=100, k='food', inc=False, n='坏数据，不该出现', d=f'{old:%Y-%m-%d}', t=0)
edge |= {'edge-bad1': ok | {'a': -500}, 'edge-bad2': ok | {'a': '五块'}, 'edge-bad3': ok | {'d': '昨天'}, 'edge-bad4': None}
save('模拟账单-极端情况.json', edge)
