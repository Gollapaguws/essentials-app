<?php
/**
 * phpList admin login page override.
 *
 * Mounted over admin/ui/phplist-ui-bootlist/pages/login.php. phpList renders a
 * failed login as bare text in a "result" div, which is easy to miss above the
 * form, so wrap the message in a Bootstrap alert and let the stock login page
 * render the form itself. Without a message (e.g. a plain visit) the variable
 * stays unset and the login page is included unchanged.
 */
if (!empty($GLOBALS['msg'])) {
    $GLOBALS['msg'] = '<div class="alert alert-danger" role="alert">'
        .htmlspecialchars($GLOBALS['msg'], ENT_QUOTES, 'UTF-8')
        .'</div>';
}

require dirname(__DIR__, 3).'/login.php';
