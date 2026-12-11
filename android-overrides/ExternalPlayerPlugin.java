package br.jullyn.player;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Abre uma URL de vídeo em um player externo (VLC, MX Player...) via Intent ACTION_VIEW.
 * JS: Capacitor.Plugins.ExternalPlayer.open({ url, title, package })
 *  - package vazio  -> mostra o seletor de apps do sistema
 *  - package preenchido (ex.: org.videolan.vlc) -> abre direto nesse app; rejeita se não estiver instalado
 */
@CapacitorPlugin(name = "ExternalPlayer")
public class ExternalPlayerPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) { call.reject("url ausente"); return; }
        String title = call.getString("title", "");
        String pkg = call.getString("package", "");

        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(Uri.parse(url), "video/*");
        i.putExtra("title", title);              // VLC e MX Player
        i.putExtra("return_result", false);      // MX Player
        i.putExtra("secure_uri", true);          // MX Player

        try {
            if (pkg != null && !pkg.isEmpty()) {
                i.setPackage(pkg);
                getActivity().startActivity(i);
            } else {
                getActivity().startActivity(Intent.createChooser(i, "Abrir com"));
            }
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("Player externo não instalado");
        } catch (Exception e) {
            call.reject("Falha ao abrir player externo: " + e.getMessage());
        }
    }
}
