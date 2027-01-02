// European Portuguese help page.
(function (strings) {
  if (typeof module === 'object') module.exports = strings;
  else (window.JELLYFIN_HELP = window.JELLYFIN_HELP || {}).pt = strings;
})({
  'help.pageTitle': 'Ajuda do plugin Jellyfin',
  'help.intro.title': 'Jellyfin para IINA',
  'help.intro.1':
    'Explore o seu servidor Jellyfin dentro do IINA e reproduza diretamente os filmes, séries e música, com títulos, legendas, progresso e episódios seguintes tratados automaticamente.',
  'help.start.title': 'Primeiros passos',
  'help.start.1':
    'Abra o navegador do Jellyfin: <strong>Plugin → Mostrar navegador do Jellyfin</strong> (<kbd>⌘⇧J</kbd>) ou o separador <strong>Jellyfin</strong> na barra lateral do leitor.',
  'help.start.2':
    'Clique em <strong>Adicionar servidor</strong> e introduza o URL do servidor, por exemplo <code>http://192.168.1.100:8096</code>.',
  'help.start.3':
    'Inicie sessão com o nome de utilizador e a palavra-passe ou use o <strong>Quick Connect</strong> e aprove o código a partir de outra aplicação Jellyfin.',
  'help.start.4':
    'Abrir um link do Jellyfin que contenha uma chave de API (como um link de transferência) também adiciona esse servidor e inicia sessão, a menos que <strong>Iniciar sessão a partir de links do Jellyfin</strong> esteja desativado.',
  'help.browse.title': 'Navegar e reproduzir',
  'help.browse.1':
    'Os cartões de Continuar a ver e A seguir reproduzem com um clique. Um filme, série ou álbum abre primeiro a sua página: carregue em <strong>Reproduzir</strong> ou clique num episódio ou faixa. A pesquisa, Continuar a ver, as suas bibliotecas, os favoritos e os álbuns de música estão todos no navegador; reproduzir um álbum coloca todas as faixas na fila. <strong>Bibliotecas</strong> mostra todas as bibliotecas de vídeo e música do servidor, incluindo vídeos caseiros, e abre-as pasta a pasta.',
  'help.browse.2':
    'Por predefinição, cada vídeo abre numa nova janela do IINA para poder continuar a navegar. Desative <strong>Abrir conteúdos numa nova janela do IINA</strong> para reproduzir na janela atual.',
  'help.browse.3':
    'Pode adicionar vários servidores e alternar entre eles no navegador. Terminar sessão remove esse servidor; precisará do URL e das credenciais para o voltar a adicionar.',
  'help.browse.userData':
    'Os botões ✓ e ♥ de um filme ou episódio marcam-no como visto ou não visto e adicionam-no aos favoritos ou removem-no deles. Séries, álbuns, artistas e músicas só têm ♥.',
  'help.playing.title': 'Durante a reprodução de um vídeo do Jellyfin',
  'help.playing.1': 'Cada uma destas funções pode ser desativada nas definições do plugin:',
  'help.playing.2':
    '<strong>Título</strong>: a janela mostra o título do Jellyfin e não o nome do ficheiro da transmissão.',
  'help.playing.3':
    '<strong>Progresso</strong>: a reprodução retoma onde ficou, a sua posição é enviada ao Jellyfin a cada 10 segundos e o item é marcado como visto aos 95%.',
  'help.playing.4':
    '<strong>Episódio seguinte</strong>: o episódio seguinte é colocado na fila e começa quando o atual termina, passando para a temporada seguinte.',
  'help.playing.5':
    '<strong>Saltar introdução e créditos</strong>: durante uma introdução, resumo, créditos, antevisão ou anúncio, aparece um botão <strong>Saltar</strong> sobre o vídeo. Clique nele ou prima <kbd>⌘⇧K</kbd>. Quando os créditos chegam ao fim e há outro episódio na fila, o botão diz <strong>Episódio seguinte</strong>, ou <strong>Reproduzir seguinte</strong> quando há outro item a seguir na lista de reprodução. Cada tipo também pode ser saltado automaticamente, após uma contagem decrescente de 5 segundos com um botão <strong>Cancelar</strong>, e marcado como capítulo (visível na barra de progresso com a definição de posição dos capítulos do IINA ativada). Requer o Jellyfin 10.10 ou mais recente com um plugin de segmentos, como o Intro Skipper, no servidor.',
  'help.playing.6':
    '<strong>Áudio e legendas</strong>: é selecionado o áudio no seu idioma preferido. As legendas só são ativadas quando prefere outro idioma ao do áudio; com <strong>Mostrar sempre legendas</strong>, também no próprio idioma do áudio.',
  'help.playing.7':
    '<strong>Ficheiros de legendas</strong>: são transferidos os ficheiros de legendas externas do item nos seus idiomas preferidos. As legendas incluídas no ficheiro de vídeo já estão disponíveis no IINA.',
  'help.menu.title': 'Menu do plugin',
  'help.menu.1': 'Em <strong>Plugin</strong> na barra de menus, na secção Jellyfin:',
  'help.menu.2':
    '<strong>Transferir legendas do Jellyfin</strong>: transfere novamente os ficheiros de legendas.',
  'help.menu.3': '<strong>Definir título do Jellyfin</strong>: obtém novamente o título.',
  'help.menu.4':
    '<strong>Mostrar navegador do Jellyfin</strong> (<kbd>⌘⇧J</kbd>): abre o navegador.',
  'help.menu.5':
    '<strong>Saltar introdução/créditos</strong> (<kbd>⌘⇧K</kbd>): salta a introdução, resumo, créditos, antevisão ou anúncio em reprodução, também durante uma contagem decrescente de salto automático.',
  'help.menu.userData':
    '<strong>Visto</strong> e <strong>Favorito</strong>: assinalados quando o item em reprodução está visto ou é um favorito no Jellyfin. Clique para alterar, na mesma conta para onde vai o progresso da reprodução.',
  'help.menu.6':
    '<strong>Versão do Jellyfin</strong>: apenas para itens com várias versões no Jellyfin (por exemplo, 4K e 1080p). Muda de versão e mantém a sua posição.',
  'help.links.title': 'Abrir links do Jellyfin diretamente',
  'help.links.1':
    'Os links abertos no IINA de outra forma (Abrir URL, uma extensão do navegador, Syncplay) recebem o mesmo tratamento quando apontam para um item do Jellyfin e incluem uma chave de API, por exemplo:',
  'help.links.2':
    'Os servidores atrás de um caminho de proxy inverso, como <code>https://example.com/jellyfin</code>, também funcionam.',
  'help.links.3':
    'Os links de páginas do Jellyfin também funcionam, como <code>https://server/web/#/details?id={ItemId}</code> da barra de endereço do Jellyfin, para um servidor em que tenha sessão iniciada no navegador do Jellyfin. Um filme, episódio ou música é reproduzido; uma playlist, álbum ou temporada reproduz todos os itens por ordem; uma série reproduz o próximo episódio.',
  'help.troubleshooting.title': 'Resolução de problemas',
  'help.troubleshooting.1': 'Não foram transferidas legendas',
  'help.troubleshooting.2':
    'Apenas são transferidos ficheiros de legendas externas e só nos seus idiomas preferidos. Verifique os códigos de idioma nas definições ou ative <strong>Transferir legendas em todos os idiomas</strong>. As legendas incorporadas no ficheiro estão no menu Legendas do IINA.',
  'help.troubleshooting.3': 'É selecionada a faixa de áudio ou de legendas errada',
  'help.troubleshooting.4':
    'Ordene os seus idiomas por preferência, o preferido primeiro. Um idioma preferido definido nas definições de Áudio ou Legendas do próprio IINA tem prioridade sobre o plugin. Para manter as faixas predefinidas do próprio ficheiro, desative <strong>Escolher áudio e legendas nos meus idiomas</strong>.',
  'help.troubleshooting.5': 'As legendas estão desativadas quando o áudio está no meu idioma',
  'help.troubleshooting.6':
    'É o comportamento predefinido: as legendas no idioma que já está a ouvir ficam desativadas. Para as ter ativadas mesmo assim, ative <strong>Mostrar sempre legendas</strong>. Requer <strong>Escolher áudio e legendas nos meus idiomas</strong>, e um idioma de legendas preferido definido nas definições do próprio IINA tem prioridade.',
  'help.troubleshooting.7': 'O progresso não aparece no Jellyfin',
  'help.troubleshooting.8':
    'Verifique se <strong>Sincronizar o progresso da reprodução com o Jellyfin</strong> está ativado. O progresso vai para a conta cuja chave de API está no link, a menos que <strong>Registar na minha conta com sessão iniciada</strong> esteja ativado.',
  'help.troubleshooting.9': 'Não aparece o botão Saltar introdução',
  'help.troubleshooting.10':
    'Os tempos da introdução e dos créditos vêm do servidor Jellyfin, não do IINA. O servidor precisa do Jellyfin 10.10 ou mais recente e de um plugin que os detete, como o Intro Skipper. Depois de instalar o plugin, execute a respetiva tarefa de deteção nas Tarefas agendadas do Jellyfin.',
  'help.troubleshooting.11': 'Comunicar um problema',
  'help.troubleshooting.12':
    'Ative o <strong>Registo de depuração</strong> nas definições do plugin e o registo nas definições avançadas do IINA, reproduza o problema e, em seguida, abra uma issue em <a href="https://github.com/mhajder/iina-jellyfin/issues">github.com/mhajder/iina-jellyfin</a> com o registo em anexo. As chaves de API e os tokens são removidos dos registos do plugin.',
});
