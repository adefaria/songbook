<?php
$playlist = $_REQUEST['playlist'] ?? $_REQUEST['set'] ?? '';
$target = 'displayplaylist.php' . ($playlist !== '' ? '?playlist=' . urlencode($playlist) : '');
header('Location: ' . $target, true, 301);
exit;
