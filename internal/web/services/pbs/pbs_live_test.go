package pbs

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// TestAgainstARealServer reads every view of a real Proxmox Backup Server, one
// kept for tests. It changes nothing. It runs only when told where:
//
//	LASTBOARD_TEST_PBS_URL=https://127.0.0.1:8007 \
//	LASTBOARD_TEST_PBS_CREDENTIALS='user@pbs!name:secret' go test -v -run Real ./internal/web/services/pbs/
func TestAgainstARealServer(t *testing.T) {
	url := os.Getenv("LASTBOARD_TEST_PBS_URL")
	if url == "" {
		t.Skip("LASTBOARD_TEST_PBS_URL is not set")
	}
	token, secret, _ := strings.Cut(os.Getenv("LASTBOARD_TEST_PBS_CREDENTIALS"), ":")
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	for _, view := range []string{viewSummary, viewMachines, viewStores, viewTasks, viewServer} {
		c := services.Config{URL: url, Values: map[string]string{"token": token, "view": view}, Secrets: map[string]string{"secret": secret}, Show: map[string]bool{"wear": true, "row_count": true}}
		start := time.Now()
		v, err := adapter{}.Read(ctx, c)
		if err != nil {
			t.Fatalf("%s: %v", view, err)
		}
		v.Charts = nil
		b, _ := json.Marshal(v)
		t.Logf("%s in %v: %s", view, time.Since(start), b)
	}
	choices, err := adapter{}.Choices(ctx, services.Config{URL: url, Values: map[string]string{"token": token}, Secrets: map[string]string{"secret": secret}})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("choices: %+v", choices)
}
