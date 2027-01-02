"""A short example of written speech, shown to Whisper in front of every piece of audio.

Whisper works in windows of half a minute and copies the style of the text before each of them. With
no text before it, it sometimes writes whole minutes without capitals and punctuation (seen on a
fast, excited speaker), and then the lines of a dub are cut in the middle of a sentence. An ordinary
sentence or two in the language of the video is enough to prevent that. See docs/QUALITY.md.
"""

from __future__ import annotations

# Everyday words only: names or terms here would make Whisper hear them in the video.
EXAMPLES = {
    "cs": "Dobrý den, vítejte zpátky. Dnes toho máme hodně, tak co kdybychom začali? Pojďme na to.",
    "de": "Hallo, willkommen zurück. Heute haben wir viel vor, also, fangen wir an? Los geht's.",
    "en": "Hello, and welcome back. We have a lot to do today, so, shall we start? Let's go.",
    "es": "Hola, bienvenidos de nuevo. Hoy tenemos mucho que hacer, así que, ¿empezamos? Vamos.",
    "fr": "Bonjour, et bon retour. Aujourd'hui, on a beaucoup à faire, alors, on commence ? Allez.",
    "hu": "Sziasztok, üdv újra itt. Ma sok dolgunk van, szóval, kezdhetjük? Vágjunk bele.",
    "it": "Ciao, bentornati. Oggi abbiamo molto da fare, quindi, cominciamo? Andiamo.",
    "ja": "こんにちは、お帰りなさい。今日はやることがたくさんあります。では、始めましょうか？",
    "nl": "Hallo, welkom terug. Vandaag hebben we veel te doen, dus, zullen we beginnen? Kom op.",
    "pl": "Cześć, witajcie ponownie. Dziś mamy dużo do zrobienia, więc, zaczynamy? Do dzieła.",
    "pt": "Olá, bem-vindos de volta. Hoje temos muito que fazer, então, vamos começar? Vamos lá.",
    "ru": "Привет, с возвращением. Сегодня у нас много дел, так что, начнём? Поехали.",
    "sk": "Dobrý deň, vitajte späť. Dnes toho máme veľa, tak čo keby sme začali? Poďme na to.",
    "uk": "Привіт, з поверненням. Сьогодні в нас багато справ, тож, почнемо? Поїхали.",
    "zh": "大家好，欢迎回来。今天我们有很多事情要做，那么，开始吧？走吧。",
}  # fmt: skip


def example(language: str | None) -> str | None:
    """None for a language without one: an example in another language would mislead Whisper."""
    return EXAMPLES.get(language or "")
