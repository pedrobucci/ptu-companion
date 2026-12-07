# Android beta.62

- Corrige a leitura de convites LAN que apontam para `localhost`, IPv4 `127/8` ou IPv6 `::1`. O app agora orienta o jogador a solicitar ao Mestre um QR/IP da rede local e bloqueia o destino também no cliente nativo.
- Atualiza a versão para `2.2.0-beta.62` e o Android `versionCode` para `2002062`.
- Mantém a assinatura de atualização correspondente à beta.61.

## Verificações do candidato

- Convite por QR, descoberta LAN e tela LAN: verificadores sintéticos passaram.
- Assinatura do APK: SHA-256 de certificado `a6f25bb18418411f10a638c494abe2fbfb8e735a432ecc2e45187e77b822f04b`, igual ao fingerprint da beta.61.
- Pacote `com.ptu.companion`, versão `2.2.0-beta.62`, código `2002062`, ABI `arm64-v8a` e alinhamento de 16 KB confirmados pelo build.
- APK SHA-256: `9a1c072fb97848f35fbe7379c89e95a446b2fdddd40009f9b912c345973386cb`.

Este é um candidato local para teste, não uma publicação. A instalação sobre a versão anterior, a leitura do QR e a conexão em aparelhos reais ainda precisam ser validadas.
