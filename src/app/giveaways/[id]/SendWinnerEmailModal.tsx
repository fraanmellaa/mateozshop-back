"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface SendWinnerEmailModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Devuelve true si el email ha salido; si no, el modal se queda abierto con el texto. */
  onSend: (subject: string, message: string) => Promise<boolean>;
  winnerEmail: string;
  winnerName: string;
  giveawayTitle: string;
}

const defaultSubject = (title: string) => `Has ganado el sorteo «${title}»`;

const defaultMessage = (name: string, title: string) =>
  `Hola${name ? ` ${name}` : ""}:\n\nHas ganado el sorteo «${title}». Te escribiremos pronto para organizar la entrega del premio.\n\nGracias por participar.\n\nMateoZ Shop`;

export default function SendWinnerEmailModal({
  isOpen,
  onClose,
  onSend,
  winnerEmail,
  winnerName,
  giveawayTitle,
}: SendWinnerEmailModalProps) {
  const [subject, setSubject] = useState(() => defaultSubject(giveawayTitle));
  const [message, setMessage] = useState(() => defaultMessage(winnerName, giveawayTitle));
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading || !subject.trim() || !message.trim()) return;
    if (!confirm(`¿Enviar este email a ${winnerEmail || winnerName}?`)) return;

    setIsLoading(true);
    let sent = false;
    try {
      sent = await onSend(subject.trim(), message.trim());
    } finally {
      setIsLoading(false);
    }
    if (sent) reset();
  };

  const reset = () => {
    onClose();
    setSubject(defaultSubject(giveawayTitle));
    setMessage(defaultMessage(winnerName, giveawayTitle));
  };

  // Cerrar sin enviar no borra lo escrito, por si se cierra sin querer.
  const handleClose = () => {
    if (isLoading) return;
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Enviar email al ganador</DialogTitle>
            <DialogDescription>
              {winnerEmail ? (
                <>
                  Para <strong>{winnerEmail}</strong>
                </>
              ) : (
                "El ganador no tiene email guardado."
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="subject">Asunto</Label>
              <Input
                id="subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Asunto del email"
                disabled={isLoading}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="message">Mensaje</Label>
              <Textarea
                id="message"
                value={message}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                  setMessage(e.target.value)
                }
                placeholder="Mensaje del email"
                rows={8}
                disabled={isLoading}
                className="resize-none"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              disabled={isLoading}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={isLoading || !subject.trim() || !message.trim()}
            >
              {isLoading ? "Enviando..." : "Enviar email"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
