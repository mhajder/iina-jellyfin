// Spanish help page.
(function (strings) {
  if (typeof module === 'object') module.exports = strings;
  else (window.JELLYFIN_HELP = window.JELLYFIN_HELP || {}).es = strings;
})({
  'help.pageTitle': 'Ayuda del plugin de Jellyfin',
  'help.intro.title': 'Jellyfin para IINA',
  'help.intro.1':
    'Explora tu servidor de Jellyfin desde IINA y reproduce directamente sus películas, series y música; los títulos, los subtítulos, el progreso y los siguientes episodios se gestionan por ti.',
  'help.start.title': 'Primeros pasos',
  'help.start.1':
    'Abre el navegador de Jellyfin: <strong>Complemento → Mostrar navegador de Jellyfin</strong> (<kbd>⌘⇧J</kbd>), o la pestaña <strong>Jellyfin</strong> de la barra lateral del reproductor.',
  'help.start.2':
    'Haz clic en <strong>Añadir servidor</strong> e introduce la URL de tu servidor, por ejemplo <code>http://192.168.1.100:8096</code>.',
  'help.start.3':
    'Inicia sesión con tu nombre de usuario y contraseña, o usa <strong>Quick Connect</strong> y aprueba el código desde otra app de Jellyfin.',
  'help.start.4':
    'Al abrir un enlace de Jellyfin que contiene una clave API (como un enlace de descarga), también se añade ese servidor y se inicia sesión, salvo que <strong>Iniciar sesión desde enlaces de Jellyfin</strong> esté desactivado.',
  'help.browse.title': 'Explorar y reproducir',
  'help.browse.1':
    'Las tarjetas de Seguir viendo y A continuación se reproducen con un clic. Una película, serie o álbum abre primero su página: pulsa <strong>Reproducir</strong> allí, o haz clic en un episodio o una pista. La búsqueda, Seguir viendo, tus bibliotecas, los favoritos y los álbumes de música están en el navegador; al reproducir un álbum se ponen en cola todas sus pistas. <strong>Bibliotecas</strong> muestra todas las bibliotecas de vídeo y música del servidor, incluidos los vídeos caseros, y las abre carpeta a carpeta.',
  'help.browse.2':
    'Por omisión, cada vídeo se abre en una ventana nueva de IINA para que puedas seguir navegando. Desactiva <strong>Abrir el contenido en una ventana nueva de IINA</strong> para reproducir en la actual.',
  'help.browse.3':
    'Puedes añadir varios servidores y cambiar entre ellos en el navegador. Al cerrar sesión se elimina ese servidor; necesitarás su URL y tus credenciales para volver a añadirlo.',
  'help.browse.userData':
    'Los botones ✓ y ♥ de una película o un episodio lo marcan como visto o no visto y lo añaden a favoritos o lo quitan. Las series, los álbumes, los artistas y las canciones solo tienen ♥.',
  'help.playing.title': 'Mientras se reproduce un vídeo de Jellyfin',
  'help.playing.1': 'Cada una de estas funciones se puede desactivar en los ajustes del plugin:',
  'help.playing.2':
    '<strong>Título</strong>: la ventana muestra el título de Jellyfin, no el nombre de archivo de la transmisión.',
  'help.playing.3':
    '<strong>Progreso</strong>: la reproducción se reanuda donde la dejaste, tu posición se envía a Jellyfin cada 10 segundos y el elemento se marca como visto al 95 %.',
  'help.playing.4':
    '<strong>Siguiente episodio</strong>: el siguiente episodio se pone en cola y empieza cuando termina el actual, pasando a la siguiente temporada si hace falta.',
  'help.playing.5':
    '<strong>Omitir intro y créditos</strong>: durante una intro, un resumen, los créditos, un avance o un anuncio, aparece un botón <strong>Omitir</strong> sobre el vídeo. Haz clic en él o pulsa <kbd>⌘⇧K</kbd>. Si los créditos llegan hasta el final y hay otro episodio en cola, el botón indica <strong>Siguiente episodio</strong>, o <strong>Reproducir siguiente</strong> cuando sigue otra cosa en la lista de reproducción. Cada tipo también se puede omitir automáticamente, tras una cuenta atrás de 5 segundos con un botón <strong>Cancelar</strong>, y marcar como capítulos (visibles en la barra de reproducción con el ajuste de posición de capítulos de IINA activado). Requiere Jellyfin 10.10 o posterior con un plugin de segmentos como Intro Skipper en el servidor.',
  'help.playing.6':
    '<strong>Audio y subtítulos</strong>: se selecciona el audio en tu idioma preferido. Los subtítulos solo se activan cuando prefieres otro idioma al del audio; con <strong>Mostrar siempre los subtítulos</strong>, también en el propio idioma del audio.',
  'help.playing.7':
    '<strong>Archivos de subtítulos</strong>: se descargan los archivos de subtítulos externos del elemento en tus idiomas preferidos. Los subtítulos incluidos en el archivo de vídeo ya están disponibles en IINA.',
  'help.menu.title': 'Menú del plugin',
  'help.menu.1':
    'En el menú <strong>Complemento</strong> de la barra de menús, en la sección de Jellyfin:',
  'help.menu.2':
    '<strong>Descargar subtítulos de Jellyfin</strong>: vuelve a descargar los archivos de subtítulos.',
  'help.menu.3': '<strong>Establecer título de Jellyfin</strong>: vuelve a obtener el título.',
  'help.menu.4':
    '<strong>Mostrar navegador de Jellyfin</strong> (<kbd>⌘⇧J</kbd>): abre el navegador.',
  'help.menu.5':
    '<strong>Omitir intro/créditos</strong> (<kbd>⌘⇧K</kbd>): salta la intro, el resumen, los créditos, el avance o el anuncio que se está reproduciendo, también durante la cuenta atrás de un salto automático.',
  'help.menu.userData':
    '<strong>Visto</strong> y <strong>Favorito</strong>: marcados cuando el elemento en reproducción está visto o es favorito en Jellyfin. Haz clic para cambiarlo, en la misma cuenta a la que va el progreso de reproducción.',
  'help.menu.6':
    '<strong>Versión de Jellyfin</strong>: solo para elementos con varias versiones en Jellyfin (por ejemplo, 4K y 1080p). Cambia de versión y conserva tu posición.',
  'help.links.title': 'Abrir enlaces de Jellyfin directamente',
  'help.links.1':
    'Los enlaces abiertos en IINA de otra forma (Abrir URL, una extensión del navegador, Syncplay) reciben el mismo tratamiento si apuntan a un elemento de Jellyfin e incluyen una clave API, por ejemplo:',
  'help.links.2':
    'También funcionan los servidores tras una ruta de proxy inverso, como <code>https://example.com/jellyfin</code>.',
  'help.links.3':
    'También funcionan los enlaces a páginas de Jellyfin, como <code>https://server/web/#/details?id={ItemId}</code> de la barra de direcciones de Jellyfin, para un servidor en el que hayas iniciado sesión en el navegador de Jellyfin. Una película, episodio o canción se reproduce; una lista de reproducción, álbum o temporada reproduce todos sus elementos en orden; una serie reproduce su siguiente episodio.',
  'help.troubleshooting.title': 'Solución de problemas',
  'help.troubleshooting.1': 'No se han descargado subtítulos',
  'help.troubleshooting.2':
    'Solo se descargan archivos de subtítulos externos, y solo en tus idiomas preferidos. Comprueba los códigos de idioma en los ajustes o activa <strong>Descargar subtítulos en todos los idiomas</strong>. Los subtítulos incrustados en el archivo están en el menú Subtítulos de IINA.',
  'help.troubleshooting.3': 'Se selecciona una pista de audio o de subtítulos incorrecta',
  'help.troubleshooting.4':
    'Ordena tus idiomas por preferencia, el preferido primero. Un idioma preferido establecido en los ajustes de Audio o Subtítulos de IINA tiene prioridad sobre el plugin. Para mantener las pistas predeterminadas del archivo, desactiva <strong>Elegir audio y subtítulos en mis idiomas</strong>.',
  'help.troubleshooting.5': 'Los subtítulos están desactivados cuando el audio está en mi idioma',
  'help.troubleshooting.6':
    'Es el comportamiento predeterminado: los subtítulos en el idioma que ya estás escuchando se dejan desactivados. Para activarlos de todos modos, activa <strong>Mostrar siempre los subtítulos</strong>. Requiere <strong>Elegir audio y subtítulos en mis idiomas</strong>, y un idioma de subtítulos preferido establecido en los ajustes propios de IINA tiene prioridad.',
  'help.troubleshooting.7': 'El progreso no aparece en Jellyfin',
  'help.troubleshooting.8':
    'Comprueba que <strong>Sincronizar el progreso de reproducción con Jellyfin</strong> está activado. El progreso se registra en la cuenta cuya clave API figura en el enlace, salvo que <strong>Registrar en mi cuenta con sesión iniciada</strong> esté activado.',
  'help.troubleshooting.9': 'No aparece el botón Omitir intro',
  'help.troubleshooting.10':
    'Los tiempos de la intro y los créditos proceden del servidor de Jellyfin, no de IINA. El servidor necesita Jellyfin 10.10 o posterior y un plugin que los detecte, como Intro Skipper. Tras instalar el plugin, ejecuta su tarea de detección en las Tareas programadas de Jellyfin.',
  'help.troubleshooting.11': 'Informar de un problema',
  'help.troubleshooting.12':
    'Activa <strong>Registro de depuración</strong> en los ajustes del plugin y el registro en los ajustes avanzados de IINA, reproduce el problema y abre una incidencia en <a href="https://github.com/mhajder/iina-jellyfin/issues">github.com/mhajder/iina-jellyfin</a> con el registro adjunto. Las claves API y los tokens se eliminan de los registros del plugin.',
});
