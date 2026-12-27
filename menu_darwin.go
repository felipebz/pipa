package main

import "github.com/wailsapp/wails/v3/pkg/application"

// setMenu gives the menu bar what macOS expects of an app. Wails' own menu
// also reloads the page (Cmd+R), which would drop what is being typed, and
// zooms it, which the page does itself.
func setMenu(app *application.App) {
	menu := app.Menu.New()
	menu.AddRole(application.AppMenu)
	menu.AddRole(application.EditMenu)
	menu.AddRole(application.WindowMenu)
	app.Menu.Set(menu)
}
