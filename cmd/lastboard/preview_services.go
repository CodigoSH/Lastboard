//go:build servicepreview

package main

// A build with the servicepreview tag offers two made-up services, for looking
// at the service widget without a real one. The binary that ships has none.
import _ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicepreview"
