# Matrículas

PWA que lê matrículas portuguesas com a câmara do telemóvel e avisa quando uma delas está na tua lista. Tudo corre no telemóvel: o vídeo não é gravado nem enviado, e a lista fica guardada só no aparelho.

## Usar no iPhone (iOS 16.4 ou mais recente)

1. Abre o endereço da app no Safari, com Wi-Fi (a primeira utilização descarrega cerca de 15 MB).
2. Partilhar > Adicionar ao ecrã principal, e abre a app a partir daí.
3. Adiciona as matrículas no separador **Lista**.
4. Põe o telemóvel na horizontal, toca em **Iniciar** e autoriza a câmara.

À esquerda da câmara aparecem as matrículas que a app vai lendo (a vermelho, as que estão na tua lista). Não ficam guardadas: desaparecem ao fechar a app.

O botão **Ecrã escuro** deixa o ecrã todo preto sem parar a leitura. O alerta aparece na mesma, e um toque volta a mostrar a câmara.

Mantém a app aberta: o iOS desliga a câmara quando a app sai do ecrã. Não mexas no telemóvel a conduzir.

## Ficheiros

- `match.js`: comparação com a lista e decisão de alertar
- `worker.js`: deteção e leitura (ONNX Runtime Web)
- `app.js`, `index.html`: interface, câmara e som
- `sw.js`: funcionamento offline. Muda `VERSION` ao publicar alterações

## Componentes de terceiros

- [onnxruntime-web](https://github.com/microsoft/onnxruntime) 1.22.0 (MIT)
- Deteção: [open-image-models](https://github.com/ankandrew/open-image-models) (código MIT)
- Leitura: [fast-plate-ocr](https://github.com/ankandrew/fast-plate-ocr) (código MIT)

Não há licença explícita para os pesos dos modelos. Confirma-a antes de um uso comercial.
