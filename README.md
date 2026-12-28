# TagAlong

[![tests](https://github.com/cagri-yalcin/tagalong/actions/workflows/tests.yml/badge.svg)](https://github.com/cagri-yalcin/tagalong/actions/workflows/tests.yml)

**Where does your login cookie go?**

A website sets a cookie once. From then on the browser takes it along by itself: to other pages, sometimes to every subdomain, sometimes without https, sometimes when another website sends a form. A few words at the end of one line decide which.

```
Set-Cookie: session=abc123; Domain=example.com; Path=/; HttpOnly; SameSite=Lax
```

This one looks careful. It still goes to `blog.example.com`, and in plain text over `http://`.

**[Try it in your browser](https://cagri-yalcin.github.io/tagalong/)**. Paste a line and see the seven cases that matter. Nothing is sent anywhere.

![A Set-Cookie line, and luggage tags that say where the cookie goes along and where it stays home](docs/demo.png)

## Look at a website

You need Node.js 20 or newer. There is nothing else to install.

```console
$ npx github:cagri-yalcin/tagalong shop.example.com
session  (from shop.example.com)
  goes along   Your other pages, like shop.example.com/
  goes along   The same address without https
  goes along   Another subdomain, like blog.example.com
  goes along   A link on another website
  stays home   A form on another website
  stays home   A picture, script or frame on another website
  stays home   JavaScript on your pages
```

It opens the address once, like a visitor without cookies does. Values are never printed. For a cookie that is set after the login, give the line yourself: `tagalong shop.example.com "session=x; Path=/"`. The exit code is 1 when a cookie goes along without https or is refused. `--json` is for other programs.

## What people get the wrong way round

- **`Domain` makes it wider.** Without it only the one host gets the cookie. With it, every subdomain does.
- **A subdomain is not another site.** `SameSite=Strict` does not hold back a hacked `blog.example.com`.
- **Without `Path` it depends on the page.** A cookie from `/account/login` goes only to addresses under `/account`.
- **Without `SameSite` there are two minutes.** Chrome treats such a cookie as `Lax`, but in the first two minutes a form on another website still gets it along. Firefox does not treat it as `Lax` at all: there the form always gets it.
- **Firefox and Chrome disagree on more.** Firefox keeps the cookies of each website apart, so a picture or a frame on another website never gets your `SameSite=None` cookie. And for `SameSite`, Chrome takes `http://` and `https://` as two websites, Firefox as one.
- **A wrong line fails in silence.** `SameSite=None` without `Secure` is thrown away, and nothing tells the server.

For a login, this is the closest to home that still works with links from outside:

```
Set-Cookie: __Host-session=…; Path=/; Secure; HttpOnly; SameSite=Lax
```

## How it is checked

`bench/real.py` runs a small server that plays all the websites. It sets random cookies in a real browser. The browser then opens pages, follows links, sends forms and loads pictures and frames between the sites, and the server writes down which cookies came along. This tool has to say the same for each.

In the largest run so far, Chromium made 320,000 decisions about 16,000 cookies, and all were as this tool said. The checks on GitHub measured 80,000 more with Firefox 162, again without a difference.

Twice, Firefox lost one or two `Partitioned` cookies of the very first group after its start. I do not know why. A group that differs is therefore asked once more, and only a difference that stays counts. The output says how often that happened.

Every push does it again in Chromium and Firefox with new cookies.

## Limits

- Safari is not measured.
- Browser settings, private windows and extensions can hold back more.
- Firefox makes exceptions for a while, for example between two websites that you have just gone to and fro between. They are switched off for the test.
- `Partitioned` together with an empty `SameSite=` does something in Firefox that I do not understand. It is left out of the test.
- Redirects between websites, requests from workers and WebSockets are not among the cases.
- The command line sees only the cookies that the server sends at the first visit, not those that scripts set.

## Before this

Many websites read a Set-Cookie line and rate its words, for example [cookie-analyzer](https://inventivehq.com/tools/security/cookie-analyzer). [MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie) explains every word. This one shows the trips, and measures them.

The list of shared names such as `co.uk` is the [Public Suffix List](https://publicsuffix.org) (MPL 2.0). The fonts are Bricolage Grotesque and Spline Sans Mono (OFL).

## Türkçe özet

Bir site çerezi bir kez verir; sonra tarayıcı onu kendiliğinden yanında taşır. Satırın sonundaki birkaç kelime nerelere gideceğini belirler. Örneğin `Domain=example.com` çerezi daraltmaz, tam tersine bütün alt alan adlarına açar; `Secure` yoksa çerez şifresiz bağlantıdan da gider. TagAlong bir `Set-Cookie` satırını okuyup çerezin yedi önemli durumda gidip gitmediğini gösterir ve giriş çerezi için en güvenli satırı önerir. Sonuçlar gerçek Chromium ve Firefox ile ölçülerek doğrulandı.

## Licence

MIT. Developed with Claude (AI) by İbrahim Çağrı Yalçın.
