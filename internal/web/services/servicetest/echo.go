// Package servicetest is a service for tests: importing it registers "echo",
// which talks to whatever test server the widget points at through the same
// client every real service uses. Only tests import it.
package servicetest

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// ID is the service's id.
const ID = "echo"

type echo struct{}

func init() { services.Register(echo{}) }

func (echo) Schema() services.Schema {
	return services.Schema{
		ID: ID, Name: "Echo",
		Fields:  []services.Field{{Key: "password", Kind: services.FieldSecret, Label: "x"}},
		Options: []services.Option{{Key: "act_run", Label: "x", Default: true}},
		Actions: []services.Action{
			{ID: "pause", Label: "x", Confirm: &services.Confirm{Title: "x", Text: "x", Button: "x"}, Choices: []services.Choice{{Value: "60000", Label: "x"}}},
			{ID: "run", Label: "x", Option: "act_run"},
			{ID: "filter", Label: "x", Toggle: true},
			{ID: "lamp", Label: "x", Toggle: true, Row: true},
		},
	}
}

// Read asks GET /read with Basic authentication ("echo" and the stored
// password) and shows the number it answers as {"hits": n}.
func (echo) Read(ctx context.Context, c services.Config) (services.View, error) {
	r, err := services.Call(ctx, c.URL, services.Request{Path: "/read", User: "echo", Password: c.Secrets["password"]})
	if err != nil {
		return services.View{}, err
	}
	switch r.Status {
	case http.StatusOK:
	case http.StatusUnauthorized:
		return services.View{}, services.ErrAuthRejected
	default:
		return services.View{}, services.ErrUnsupported
	}
	var body struct {
		Hits float64 `json:"hits"`
	}
	if json.Unmarshal(r.Body, &body) != nil {
		return services.View{}, services.ErrUnsupported
	}
	is := true
	return services.View{KPIs: []services.KPI{{Key: "hits", Label: "x", Value: services.Num(body.Hits)}},
		Rows: []services.Row{{Name: "Lamp", Act: &services.RowAct{ID: "lamp", On: "lamp-1", Is: &is}}}}, nil
}

// Choices asks the same as Read and offers the number it answers.
func (e echo) Choices(ctx context.Context, c services.Config) (map[string][]services.Choice, error) {
	v, err := e.Read(ctx, c)
	if err != nil {
		return nil, err
	}
	n := strconv.Itoa(int(*v.KPIs[0].Value))
	return map[string][]services.Choice{"thing": {{Value: n, Label: n}}}, nil
}

// Act sends POST /act {"action": …, "value": …}; a 410 is the service saying no.
func (e echo) Act(ctx context.Context, c services.Config, action, value string) error {
	return e.send(ctx, c, map[string]string{"action": action, "value": value})
}

// ActOn sends the same, with "on".
func (e echo) ActOn(ctx context.Context, c services.Config, action, on, value string) error {
	return e.send(ctx, c, map[string]string{"action": action, "on": on, "value": value})
}

func (echo) send(ctx context.Context, c services.Config, what map[string]string) error {
	b, _ := json.Marshal(what)
	r, err := services.Call(ctx, c.URL, services.Request{Method: http.MethodPost, Path: "/act", Body: b,
		User: "echo", Password: c.Secrets["password"]})
	if err != nil {
		return err
	}
	switch r.Status {
	case http.StatusOK:
		return nil
	case http.StatusGone:
		return services.ErrRefused
	case http.StatusUnauthorized:
		return services.ErrAuthRejected
	}
	return services.ErrUnsupported
}
