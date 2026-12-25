# Huisje Verlichting

Eenvoudige Nederlandse web-app om het 24-uurs lichtschema en de dagduur van het modelhuisje (Arduino Uno + PCA9685) via USB in te stellen.

**Live app (GitHub Pages):** https://xqzy.github.io/huisje/

## Gebruik op de laptop van je vader (Windows)
1. Open **Google Chrome** of **Microsoft Edge** en ga naar `https://xqzy.github.io/huisje/`.
2. *(Optioneel — aanrader)* Installeer als bureaublad-app: klik op het **Installeren**-icoontje rechts in de adresbalk (of menu → *Opslaan en delen → Pagina installeren als app*). Daarna staat er één **Huisje**-icoon op zijn bureaublad en werkt de app ook als het internet even wegvalt.
3. Sluit de USB-kabel van de Arduino Uno aan en klik op **Verbind met huisje**.
   * Na de eerste keer onthoudt Chrome de USB-poort automatisch.

## Lokaal testen op MacBook
```bash
python3 -m http.server 8080
```
Open `http://localhost:8080` in **Google Chrome**.
