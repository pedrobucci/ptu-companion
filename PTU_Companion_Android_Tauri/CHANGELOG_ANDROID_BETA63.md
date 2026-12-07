# Android beta.63

- Oculta no Android os controles de GM Override do cabeçalho, das configurações e da ficha do Trainer. As validações e requisições do Android sempre usam o modo sem Override, mesmo se o save contiver a preferência habilitada.
- Mantém a preferência legada e os GM Grants no save; nada é apagado ou reescrito. A edição Windows mantém o controle do Mestre.
- Inclui a correção de convite LAN da beta.62 para `localhost`, IPv4 `127/8` e IPv6 `::1`.
- Atualiza para `2.2.0-beta.63` e Android `versionCode` `2002063`.

O teste Chromium cobre a UI Android, o bloqueio de Override salvo e a preservação de GM Grants. Instalação/atualização e QR em aparelho real ainda precisam ser testados. Este é um candidato local, não uma publicação.

- APK SHA-256: `36211690e3c44cf18a49613a01df8713dd8bb5d1ef37c6bd3d87a83154471691`.
- Certificado SHA-256 (igual à beta.61/62): `a6f25bb18418411f10a638c494abe2fbfb8e735a432ecc2e45187e77b822f04b`.
- Arquivos do candidato: `E:\Pokémon\PTU-Workspace\builds\android\2.2.0-beta.63`.
