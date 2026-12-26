<p align="center">
  <img src="https://raw.githubusercontent.com/polza-ai/dsh-plugin-polza/main/icon.svg" width="72" alt="Польза">
</p>

<h1 align="center">Польза для DeepSeek Harness</h1>

<p align="center">
  290+ моделей Anthropic, OpenAI, Google, DeepSeek, Qwen, Moonshot, Z.ai — с оплатой в рублях через <a href="https://polza.ai">polza.ai</a>.<br>
  Вход аккаунтом Пользы, баланс и расход прямо в интерфейсе, генерация картинок и видео, голосовой ввод на GigaAM.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@polza-ai/dsh-plugin-polza"><img src="https://img.shields.io/npm/v/@polza-ai/dsh-plugin-polza?color=6FA30C&label=npm" alt="npm"></a>
  <img src="https://img.shields.io/badge/DeepSeek%20Harness-0.2%20%7C%200.3%20RC-0C0E12" alt="DeepSeek Harness 0.2 / 0.3 RC">
  <img src="https://img.shields.io/badge/license-MIT-lightgrey" alt="MIT">
</p>

![Агент рисует иллюстрацию через Пользу, расход сессии виден под полем ввода](https://raw.githubusercontent.com/polza-ai/dsh-plugin-polza/main/docs/media/demo.gif)

## Установка

В приложении DeepSeek Harness: **Плагины → Добавить плагин** → `@polza-ai/dsh-plugin-polza`, или в терминале:

```sh
dsh plugin --profile desktop add @polza-ai/dsh-plugin-polza
```

Перезапустите приложение, откройте **Настройки → Польза** и нажмите **Войти через Пользу**.

При первом подключении Polza становится провайдером по умолчанию, если до этого
по умолчанию был выбран DeepSeek. Harness выбирает первую доступную модель из
вашего списка Polza с поддержкой инструментов. Открытый пикер обновляется без
перезапуска. Сессии со своим выбором модели продолжают его использовать.
Оба аккаунта могут быть подключены одновременно. Чтобы снова использовать
официальный аккаунт DeepSeek, выберите его модель в пикере.

### Обновление

Для установки из npm плагин по умолчанию проверяет и устанавливает совместимые
стабильные выпуски при запуске Harness. Переключатель находится в
**Настройки → Польза → Обновлять плагин при запуске Harness**. Кнопка
**Проверить обновления** работает независимо от переключателя и показывает
доступную версию. Если Harness
сообщит, что нужен перезапуск, полностью выйдите из приложения и откройте его снова.
Локальные сборки и установки из Git обновляются вручную.

Чтобы перейти со старого выпуска без автообновления, откройте
**Плагины → Польза → Версии** и выберите опубликованную версию или установите её
через CLI. Например:

```sh
dsh plugin --profile desktop add @polza-ai/dsh-plugin-polza@0.3.4
```

## Что внутри

### Модели Пользы в пикере
Группа **Polza** с иконками провайдеров. Список собирается в настройках — или одним кликом из пресетов
«Популярные», «Для кода», «Дёшево», составленных по реальной статистике Пользы.

Для моделей Polza в меню пикера между **Моделью** и **Усилием** есть пункт
**Провайдер**. Отметьте один или несколько маршрутов. Выбранные поднимутся вверх
в порядке нажатия. Стрелки меняют приоритет, повторное нажатие возвращает
провайдера на его место в каталоге. Порядок сохраняется отдельно для каждой модели.
**Авто** снимает все отметки и возвращает обычную маршрутизацию Пользы.

![Пикер моделей](https://raw.githubusercontent.com/polza-ai/dsh-plugin-polza/main/docs/screenshots/picker.jpg)

### Аккаунт, баланс и модели — в настройках
Баланс организации, остаток лимита ключа, расход. Каталог из 290 моделей с ценами в ₽ за миллион токенов,
поиском, фильтром по вендору и меткой «без инструментов» для моделей, которые агенту не подходят.

![Раздел «Польза» в настройках](https://raw.githubusercontent.com/polza-ai/dsh-plugin-polza/main/docs/screenshots/settings-account.jpg)
![Каталог моделей с иконками и пресетами](https://raw.githubusercontent.com/polza-ai/dsh-plugin-polza/main/docs/screenshots/settings-models.jpg)

### ФЗ-152
Модели, которые обрабатывают данные в РФ по 152-ФЗ, отмечены бейджем — есть фильтр «Только ФЗ-152».

![Фильтр ФЗ-152](https://raw.githubusercontent.com/polza-ai/dsh-plugin-polza/main/docs/screenshots/fz152.jpg)

### Расход сессии в рублях
Под полем ввода — сколько стоила сессия. При наведении: последний вызов, попадание в кэш, токены и
разбивка по моделям, включая генерацию картинок.

![Расход сессии](https://raw.githubusercontent.com/polza-ai/dsh-plugin-polza/main/docs/screenshots/spend.jpg)

### Картинки и видео
Агент рисует и делает ролики через Media API Пользы — Nano Banana, GPT Image, Seedream, FLUX, Seedance,
Kling, Veo. Результат появляется в чате, файлы сохраняются в `polza-media/` рабочей папки.

![Картинка в чате](https://raw.githubusercontent.com/polza-ai/dsh-plugin-polza/main/docs/screenshots/image-in-chat.jpg)

### Экономия на служебных задачах
Заголовки сессий и сжатие контекста идут на дешёвой модели (по умолчанию DeepSeek V4.1 Flash) —
основная модель тратится только на работу.

![Модель для служебных задач](https://raw.githubusercontent.com/polza-ai/dsh-plugin-polza/main/docs/screenshots/side-model.jpg)

### Баланс всегда на виду
В футере сайдбара — доступный баланс. Когда денег мало или упёрлись в лимит ключа, плагин предупредит
и предложит пополнить, вместо непонятной ошибки.

![Баланс Пользы](https://raw.githubusercontent.com/polza-ai/dsh-plugin-polza/main/docs/screenshots/balance.jpg)

### Голосовой ввод на GigaAM
Включите плагин «Голосовой ввод» и выберите службу распознавания **«Польза · GigaAM»** — облачное
распознавание русской речи без установки моделей.

## Команда `/polza`
То же из чата:

| | |
|---|---|
| `/polza login` | вход через polza.ai в браузере |
| `/polza key pza_…` / `/polza logout` | сохранить / удалить ключ |
| `/polza balance` | баланс организации и лимит ключа |
| `/polza models` | модели в пикере с ценами |
| `/polza catalog <поиск>` | поиск по каталогу Пользы |

## Совместимость
DeepSeek Harness с 0.2.2-rc.1 в линейке 0.2 и релиз-кандидаты 0.3.0 и 0.4.0. Сборка и тесты используют Harness 0.3.0-rc.5. Точный диапазон установки задан в `engines.dsh`.

## Лицензия
MIT © АО «ПОЛЬЗА.АИ»
